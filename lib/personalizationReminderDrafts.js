// Draft planning only. No worker or email sender imports this module until copy approval.
export const REMINDER_DAYS=Object.freeze([2,5]);
export function unfinishedReminderSets(order,sets,day,now=Date.now()){
 if(!REMINDER_DAYS.includes(day)||order.cancelled_at||order.refunded||order.test_order||order.internal_test)return [];
 const purchased=Date.parse(order.purchased_at);
 if(!Number.isFinite(purchased)||now<purchased+day*86400000)return [];
 return sets.filter(set=>set.status==='draft'&&!set.revoked_at&&!set.submitted_at&&Date.parse(set.expires_at)>now);
}
