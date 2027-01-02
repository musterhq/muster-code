"""Direct source adapters for employee-owned, one-use private work rules."""
import base64
import json
import os
import re
import time
from pathlib import Path

import frappe
from muster_enterprise.config import get as setting

from muster_enterprise import api, google, google_events, mattermost_threads as mm, providers, whatsapp_events as wa


def since(rule):
    return int(frappe.utils.get_datetime(rule.begins).replace(tzinfo=__import__('zoneinfo').ZoneInfo(frappe.utils.get_system_timezone())).timestamp()*1000)


def gmail(rule):
    """Require a genuine sent-to-self message, fetch its complete plain-text MIME part."""
    _,grant=google_events._grant(rule.employee,rule.source_workspace,'gmail')
    refresh=frappe.get_doc(google.DOCTYPE,grant.name).get_password("refresh_token")
    token=google._tokens("gmail",grant_type="refresh_token",refresh_token=refresh)["access_token"]
    def get(url,**params):
        return google._call("GET",url,headers={"Authorization":"Bearer "+token},params=params)
    if not frappe.db.exists('Muster Event Watch',dict(employee=rule.employee,workspace=rule.source_workspace,
                service='gmail',scope='from:me to:me subject:Muster',enabled=1)):
        api.deny()
    start=since(rule)
    query=f'from:me to:me subject:"Muster {rule.keyword}" after:{start//1000}'
    for item in get(google.MAIL,q=query,maxResults=5,fields='messages/id,resultSizeEstimate').get('messages',[]):
        msg=get(google.MAIL+'/'+item['id'],format='full',fields='id,labelIds,internalDate,payload(mimeType,body,parts(mimeType,body),headers)')
        data=msg['payload']
        headers={h['name'].lower():h['value'] for h in data['headers']}
        if 'SENT' not in msg['labelIds'] or int(msg['internalDate'])<=start:continue
        body=next((p['body'].get('data') for p in data.get('parts',[data]) if p.get('mimeType')=='text/plain'),None)
        if not body or len(body)>5500:continue
        yield msg['id'],headers['subject']+'\n'+base64.urlsafe_b64decode(body).decode().strip()


def mm_session(rule):
    data=mm._config()
    user,space=rule.employee,rule.source_workspace
    route=mm._route(data,user,space)
    _,target,headers,verify=providers._worker_grant(space)
    host,*approved=target.split('|')
    token=mm._bot_token(data)
    if not route or not token:api.deny()
    reader=mm._Client(host,headers)
    bot=mm._Client(host,{"Authorization":"Bearer "+token,"Accept":"application/json"})
    me=route['mattermost_user'];ch=route['channel']
    verify()
    if not (mm._checks(api.settings(),user,space,mm.MIN_UNITS,data,route,me,ch,approved,reader,bot)
             and mm._private_pair(bot,ch,me,data['bot_id'])):
        api.deny()
    return data,route,reader,bot,ch,me


def mattermost(rule):
    data,route,reader,bot,ch,me=mm_session(rule)
    now=mm._now_ms()
    for key,post in reader.recent(ch,max(since(rule),route['since_ms'],now-mm.FRESH_MS)).items():
        if mm._request(post,key,ch,me,route,data['bot_id'],now) and mm._thread_root(reader,post,ch):
            yield key,post['message']


def self_folder(rule):
    settings=setting('muster_self_gateway') or {}
    folder=Path(settings.get('directory',''))
    config=wa._config()
    if not folder.is_absolute() or not config:api.deny()
    account=wa._account_for(config[0],rule.employee,rule.source_workspace,'whatsapp')
    if (not account or account.get('allow_self_reply') is not True or not account.get('scopes',{}).get('self')
            or settings.get('account') not in config[0]['accounts']
            or config[0]['accounts'][settings['account']] != account):api.deny()
    if not frappe.db.exists("Muster Event Watch",dict(employee=rule.employee,workspace=rule.source_workspace,
                service='whatsapp',scope='self',enabled=1)):api.deny()
    return folder


def whatsapp(rule):
    root=self_folder(rule)
    for path in sorted((root/'inbound').glob('*.json')):
        if not re.fullmatch('[0-9a-f]{64}',path.stem) or path.is_symlink() or path.stat().st_size>12000:continue
        if path.stat().st_mtime*1000<since(rule):continue
        evt=json.loads(path.read_text())
        if (evt.get('source')=='WhatsApp' and evt.get('sender')=='Self' and evt.get('id')==path.stem
                and since(rule)<evt['created_ms']<=int(time.time()*1000)+5000
                and 0<=time.time()*1000-evt['created_ms']<1800000):
            yield evt['id'],evt['text']


def incoming(rule):
    return {"Gmail":gmail,"WhatsApp":whatsapp,"Mattermost":mattermost}[rule.channel](rule)


def deliver(rule,order,body):
    """Never retry an uncertain external send. A submitted message is not proof of delivery."""
    if rule.channel=='Gmail' or not rule.private_reply:return 'Inbox only'
    if rule.channel=='WhatsApp':
        root=self_folder(rule)
        if not re.fullmatch('[0-9a-f]{64}',order.source_id):api.deny()
        source=dict(whatsapp(rule))
        if source.get(order.source_id)!=order.request_text:api.deny()
        path=root/'replies'/(order.source_id+'.json')
        path.parent.mkdir(exist_ok=True,mode=0o700)
        with os.fdopen(os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600),'w') as out:
            json.dump(dict(id=order.source_id,text=body[:1600]),out)
        return 'Submitted to gateway'
    data,route,reader,bot,ch,me=mm_session(rule)
    post=reader.post(order.source_id)
    if (post.get("message")!=order.request_text or not mm._request(post,order.source_id,ch,me,route,data["bot_id"],mm._now_ms())):
        api.deny()
    root=mm._thread_root(reader,post,ch)
    if not root:api.deny()
    from muster_enterprise import policy
    key=policy.request_key(api.settings().site_id,rule.employee,rule.source_workspace,mm.KIND,[ch,order.source_id])
    claim=frappe.db.get_value("Muster Message",{"request_key":key,"owner":rule.employee},"name")
    if not claim:api.deny()
    if mm._send(bot,data,ch,root,claim,'Employee',body[:2000],0,rule.employee,rule.source_workspace,post)!=1:
        return 'Delivery uncertain'
    return 'Thread confirmed'
