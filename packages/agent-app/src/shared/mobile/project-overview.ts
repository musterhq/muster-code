export type MobileProjectOverviewRow={id:string;title:string;detail:string;meta?:string;chatId?:string;avatar?:string;isAgent?:boolean};
export type MobileProjectOverview={id:string;name:string;goal:string;sections:Record<'roster'|'context'|'memory'|'ledger'|'schedules'|'automations',MobileProjectOverviewRow[]|null>};
