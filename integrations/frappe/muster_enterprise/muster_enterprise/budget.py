"""Model budgets in tokens and money. Reserve an upper bound before a call, settle to reported usage after.

- Reservation: ceil(UTF-8 bytes / 3) for the input plus the whole output allowance. No tokenizer runs
  before the call, so this is a bound, not a count. The provider's usage report replaces it afterwards. A
  missing or implausible report keeps the reservation. A provider that refused the call (an HTTP error)
  releases it.
- Cost: each model's input and output price per 1M tokens, in the site currency, from the Models table in
  Muster Settings. A Flow model or a ``muster_models`` profile can carry the same two prices. Without a
  price, the call counts tokens only and its cost is shown as "cost unknown".
- Two daily allowances per person: Chat (what the person asks for) and Background work (24/7 agents,
  wakes, summaries, team turns and automatic orders). Each lane has the workspace row's token limit and an
  optional money allowance from Muster Settings. A monthly money cap applies to each workspace as a whole.
- Every check and every reservation happens under the person's budget lock, the same key ordinary chats
  hold. The lock is re-entrant inside one worker thread, so a turn that already holds it can reserve.
"""
import datetime
import math
import threading

import frappe

from muster_enterprise import policy

LEDGER = "Muster Budget Entry"
CHAT, BACKGROUND = "Chat", "Background"
LANES = (CHAT, BACKGROUND)
BYTES_PER_TOKEN = 3
ENVELOPE = 48
# Conversion for data written before token budgets. A legacy unit was a UTF-8 byte or, for direct chat, a
# provider token. A token is at least one byte, so one legacy unit converts to one token: past charges are
# never undercounted and no existing limit shrinks. See patches/token_budgets.py.
LEGACY_UNITS_PER_TOKEN = 1
MILLION = 1_000_000
_held = threading.local()


class Exhausted(Exception):
    """A plain-language refusal. ``lane`` says which allowance ran out."""

    def __init__(self, message, lane, scope="day"):
        super().__init__(message)
        self.message, self.lane, self.scope = message, lane, scope


def tokens(*texts):
    """Upper-bound input estimate for the given prompt parts."""
    size = 0
    for text in texts:
        if text:
            size += len(text.encode()) if isinstance(text, str) else len(text)
    return math.ceil(size / BYTES_PER_TOKEN) + ENVELOPE


def today():
    return str(frappe.utils.today())


def next_day():
    """Start of the next budget day in site time."""
    return frappe.utils.get_datetime(frappe.utils.add_days(today(), 1))


def key(site_id, user, workspace):
    return policy.request_key(site_id, user, workspace, "Agent", "budget")


class hold:
    """The person's budget lock for one workspace. Re-entrant in one thread; otherwise frappe.cache.lock."""

    def __init__(self, site_id, user, workspace, timeout=65, blocking_timeout=1):
        self.name = key(site_id, user, workspace)
        self.timeout, self.blocking = timeout, blocking_timeout
        self.lock = None
        self.outermost = False

    def acquire(self):
        held = _names()
        if held.get(self.name):
            held[self.name] += 1
            self.outermost = False
            return True
        lock = _lock(self.name, self.timeout, self.blocking)
        lock.__enter__()
        self.lock = lock
        held[self.name] = 1
        self.outermost = True
        return True

    def release(self):
        held = _names()
        held[self.name] = held.get(self.name, 1) - 1
        if held[self.name] <= 0:
            held.pop(self.name, None)
            lock, self.lock = self.lock, None
            if lock is not None:
                lock.__exit__(None, None, None)

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, *exc):
        self.release()
        return False


def _names():
    if not hasattr(_held, "names"):
        _held.names = {}
    return _held.names


def _short(name):
    # Person-wide and workspace-wide sums: held only for the check and insert, always in the same order.
    return _lock(name, 15, 10)


# The only side effects, kept in four small functions so offline tests can replace them.
def _lock(name, timeout, blocking_timeout):
    return frappe.cache.lock(name, timeout=timeout, blocking_timeout=blocking_timeout)


def _commit():
    frappe.db.commit()


def _insert(fields):
    doc = frappe.get_doc(dict(doctype=LEDGER, **fields))
    doc.insert(ignore_permissions=True)
    return doc.name


def _write(name, fields):
    frappe.db.set_value(LEDGER, name, fields, update_modified=False)


def price(config, site=None):
    """(input, output) per 1M tokens in the site currency, or None when the cost is unknown."""
    if not isinstance(config, dict):
        return None
    names = {str(config.get(k)) for k in ("model", "name") if config.get(k)}
    site = site or frappe.get_single("Muster Settings")
    rows = getattr(site, "models", None)
    for row in rows if isinstance(rows, (list, tuple)) else []:
        pair = _pair(getattr(row, "input_price_per_million", None), getattr(row, "output_price_per_million", None))
        if getattr(row, "model", None) in names and pair:
            return pair
    return _pair(config.get("input_price_per_million"), config.get("output_price_per_million"))


def _pair(a, b):
    try:
        a, b = float(a), float(b)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(a) and math.isfinite(b)) or a < 0 or b < 0 or (a == 0 and b == 0):
        return None
    return a, b


def cost(rate, input_tokens, output_tokens):
    if not rate:
        return 0.0
    return round((input_tokens * rate[0] + output_tokens * rate[1]) / MILLION, 6)


def currency():
    value = frappe.db.get_default("currency")
    return value if isinstance(value, str) and len(value) == 3 and value.isalpha() else ""


def money(amount, code=None):
    """₹420, ₹1,250.50 — the symbol from the Currency record, else the code."""
    code = currency() if code is None else code
    symbol = (frappe.db.get_value("Currency", code, "symbol") if code else "") or (code + " " if code else "")
    text = f"{amount:,.2f}"
    return symbol + (text[:-3] if text.endswith(".00") else text)


def _number(value):
    try:
        value = float(value or 0)
    except (TypeError, ValueError):
        return 0.0
    return value if math.isfinite(value) and value > 0 else 0.0


def allowance(site, lane):
    return _number(getattr(site, "daily_chat_allowance" if lane == CHAT else "daily_background_allowance", 0))


def _sum(filters, field):
    from frappe.query_builder.functions import Sum
    entry = frappe.qb.DocType(LEDGER)
    where = None
    for name, value in filters.items():
        clause = entry[name] == value
        where = clause if where is None else where & clause
    return frappe.qb.from_(entry).select(Sum(entry[field])).where(where).run()[0][0] or 0


def used(user, workspace, lane, day=None):
    """Tokens charged today for this person, workspace and lane (reservations included)."""
    return int(_sum(dict(employee=user, workspace=workspace, lane=lane, day=day or today()), "tokens"))


def spent(user, lane, day=None):
    """Money charged today for this person and lane, across workspaces."""
    return float(_sum(dict(employee=user, lane=lane, day=day or today()), "cost"))


def month_spent(workspace, month=None):
    return float(_sum(dict(workspace=workspace, month=month or today()[:7]), "cost"))


class Ticket:
    def __init__(self, name, lane, prompt, limit, rate):
        self.name, self.lane, self.prompt, self.limit, self.rate = name, lane, prompt, limit, rate

    @property
    def reserved(self):
        return self.prompt + self.limit


def _refusal(lane, scope, used_amount, limit_amount, code=None, kind="money"):
    if lane == BACKGROUND:
        if scope == "month":
            return Exhausted("Background work paused until next month: this workspace's monthly allowance is used.",
                             lane, scope)
        return Exhausted("Background work paused until tomorrow: today's allowance is used.", lane, scope)
    if scope == "month":
        return Exhausted(f"This workspace has used {money(used_amount, code)} of its {money(limit_amount, code)} "
                         "monthly allowance. Ask your administrator to raise it.", lane, scope)
    if kind == "tokens":
        return Exhausted(f"You've used {int(used_amount):,} of your {int(limit_amount):,} daily chat tokens. "
                         "Try a shorter request or wait until tomorrow.", lane, scope)
    return Exhausted(f"You've used {money(used_amount, code)} of your {money(limit_amount, code)} daily chat "
                     "allowance. Try a shorter request or wait until tomorrow.", lane, scope)


def reserve(user, row, lane, config, prompt, output, *, minimum=None, source="", site=None):
    """Admit one model call under the budget lock and record its reservation.

    ``output`` is the largest completion wanted. It shrinks to what is left, down to ``minimum`` (default:
    all of it). Raises Exhausted with a plain-language message. Commits, so concurrent jobs see the charge.
    """
    if lane not in LANES:
        raise ValueError("Unknown budget lane")
    site = site or frappe.get_single("Muster Settings")
    minimum = output if minimum is None else minimum
    rate = price(config, site)
    code = currency() if rate else ""
    day = today()
    site_id = getattr(site, "site_id", "")
    site_id = site_id if isinstance(site_id, str) else ""
    with hold(site_id, user, row.name, blocking_timeout=15) as held:
        with _short(policy.request_key(site_id, user, "", "Agent", "budget-person")):
            with _short(policy.request_key(site_id, "", row.name, "Agent", "budget-month")):
                if held.outermost:
                    # End a snapshot taken before the wait. A caller that already held the lock started a
                    # fresh one when it took it, and may hold row locks this must not release.
                    _commit()
                cap = int(getattr(row, "daily_budget", 0) or 0)
                charged = int(_agent().consumed_units(user, row.name, lane))
                # (room for output tokens, refusal), most specific first: the monthly cap, then money, then tokens.
                limits = []
                if rate:
                    monthly = _number(getattr(site, "workspace_monthly_cap", 0))
                    if monthly:
                        paid = month_spent(row.name, day[:7])
                        limits.append((_room(monthly - paid, rate, prompt), _refusal(lane, "month", paid, monthly, code)))
                    daily = allowance(site, lane)
                    if daily:
                        paid = spent(user, lane, day)
                        limits.append((_room(daily - paid, rate, prompt), _refusal(lane, "day", paid, daily, code)))
                limits.append((cap - charged - prompt, _refusal(lane, "day", charged, cap, kind="tokens")))
                limit = min([int(output)] + [room for room, _ in limits])
                if limit < minimum or limit <= 0:
                    raise next((refusal for room, refusal in limits if room < max(minimum, 1)), limits[-1][1])
                name = _insert(dict(employee=user, workspace=row.name, lane=lane, day=day, month=day[:7],
                                    model=str((config or {}).get("model") or "")[:140], source=str(source)[:140],
                                    state="Reserved", input_tokens=prompt, output_tokens=limit,
                                    tokens=prompt + limit, cost=cost(rate, prompt, limit), priced=1 if rate else 0))
                _commit()
    return Ticket(name, lane, prompt, limit, rate)


def _agent():
    # agent.consumed_units is the one public reader of the token ledger (and the seam tests replace).
    from muster_enterprise import agent
    return agent


def _room(money_left, rate, prompt):
    """Output tokens the remaining money still buys after the prompt."""
    left = money_left - prompt * rate[0] / MILLION
    if left < 0:
        return -1
    return math.floor(left * MILLION / rate[1]) if rate[1] else 10 ** 9


def settle(ticket, usage=None, *, spent_call=True):
    """Replace the reservation with the provider-reported usage. Returns the tokens charged.

    usage: ``{"prompt": n, "total": m}`` as agent.complete reports it. An implausible report keeps the
    reservation. ``spent_call=False`` (the provider refused with an HTTP error) releases it.
    """
    if ticket is None:
        return 0
    state = "Settled"
    prompt, output = ticket.prompt, ticket.limit
    if _plausible(ticket, usage):
        prompt, output = usage["prompt"], usage["total"] - usage["prompt"]
    elif not spent_call:
        prompt, output, state = 0, 0, "Released"
    _write(ticket.name, dict(state=state, input_tokens=prompt, output_tokens=output, tokens=prompt + output,
                             cost=cost(ticket.rate, prompt, output)))
    _commit()
    return prompt + output


def _plausible(ticket, usage):
    if not isinstance(usage, dict):
        return False
    prompt, total = usage.get("prompt"), usage.get("total")
    return (type(prompt) is int and type(total) is int and 0 < prompt <= total
            and total - prompt <= ticket.limit and prompt <= ticket.prompt * BYTES_PER_TOKEN)


def status(user, row, lane=CHAT, site=None):
    """The display counter for the existing meters: tokens, plus money when an allowance and price apply."""
    site = site or frappe.get_single("Muster Settings")
    day = today()
    result = dict(used=int(_agent().consumed_units(user, row.name, lane)), limit=int(getattr(row, "daily_budget", 0) or 0), day=day)
    daily = allowance(site, lane)
    code = currency()
    if daily and code:
        result.update(spent=round(spent(user, lane, day), 2), allowance=round(daily, 2), currency=code)
    return result


def seconds_to_next_day():
    return max(60, int((next_day() - frappe.utils.now_datetime()) / datetime.timedelta(seconds=1)))
