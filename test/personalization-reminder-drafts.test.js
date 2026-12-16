import test from 'node:test';import assert from 'node:assert/strict';
import {unfinishedReminderSets} from '../lib/personalizationReminderDrafts.js';
const purchased=Date.parse('2026-12-01T00:00:00Z'),order={purchased_at:new Date(purchased).toISOString()},draft={id:'draft',status:'draft',expires_at:'2027-01-01T00:00:00Z'};
test('reminders are planned at day two and five only for unfinished active sets',()=>{
 assert.equal(unfinishedReminderSets(order,[draft],2,purchased+47*3600000).length,0);
 assert.equal(unfinishedReminderSets(order,[draft],2,purchased+48*3600000).length,1);
 assert.equal(unfinishedReminderSets(order,[draft],5,purchased+120*3600000).length,1);
 for(const set of [{...draft,status:'submitted'},{...draft,submitted_at:'2026-12-02'},{...draft,revoked_at:'2026-12-02'},{...draft,expires_at:'2026-12-02'}])assert.equal(unfinishedReminderSets(order,[set],5,purchased+120*3600000).length,0);
 for(const flags of [{cancelled_at:'2026-12-02'},{refunded:true},{test_order:true},{internal_test:true}])assert.equal(unfinishedReminderSets({...order,...flags},[draft],5,purchased+120*3600000).length,0);
 assert.equal(unfinishedReminderSets(order,[draft,{...draft,id:'done',status:'submitted'}],2,purchased+72*3600000).length,1);
});
