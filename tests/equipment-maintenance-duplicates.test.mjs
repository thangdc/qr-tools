import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDuplicateEquipmentCodes, EquipmentMaintenanceMapper, EquipmentMaintenanceValidator, equipmentMaintenanceWorkflow, createEquipmentMaintenanceRecord } from '../packages/workflows/equipment-maintenance/src/index.ts';
import { WorkflowImportService } from '../packages/workflow-engine/src/import-pipeline.ts';

test('preview detects duplicate asset code with row numbers', () => {
  assert.deepEqual(findDuplicateEquipmentCodes(['EQ-1', 'EQ-1']), [{code:'EQ-1',row:2,firstRow:1}]);
});
test('preview matches trimmed session identity', () => {
  assert.deepEqual(findDuplicateEquipmentCodes([' EQ-1 ', 'EQ-1', ' EQ-1']), [{code:'EQ-1',row:2,firstRow:1},{code:'EQ-1',row:3,firstRow:1}]);
});
test('blank IDs handled by existing required validation and IDs remain case sensitive', () => {
  assert.deepEqual(findDuplicateEquipmentCodes([undefined, '', '   ', 'EQ-1','eq-1']), []);
});
test('20 unique asset IDs remain valid', () => {
  assert.deepEqual(findDuplicateEquipmentCodes(Array.from({length:20},(_,i)=>'DEMO-'+i)), []);
});
const row = (id, name='Device', location='Room') => ({'Asset ID':id,'Asset Name':name,Location:location});
function fixture() {
  const saves=[];
  const service=new WorkflowImportService({persistence:{records:{async save(record){saves.push(record);}}},qrEncoder:{encode(identity){return identity.recordId;}}});
  const run = rows => service.import({async load(){return rows;}},equipmentMaintenanceWorkflow,new EquipmentMaintenanceMapper(),new EquipmentMaintenanceValidator(),createEquipmentMaintenanceRecord);
  return {saves,run};
}
test('Excel import duplicate rejects entire batch before save', async () => {
  const {saves,run}=fixture();
  await assert.rejects(run([row('EQ-0'),row('EQ-1','Laptop'),row('EQ-1','Monitor')]),/duplicate record ID "EQ-1" on row 3 \(first on row 2\)/);
  assert.equal(saves.length,0);
});
test('Excel import missing location rejects before any save', async () => {
  const {saves,run}=fixture();
  await assert.rejects(run([row('EQ-0'),row('EQ-1','Monitor','')]),/location/);
  assert.equal(saves.length,0);
});
test('Excel import 20 unique rows preserves count and order', async () => {
  const {saves,run}=fixture(); const rows=Array.from({length:20},(_,i)=>row('DEMO-'+i));
  const result=await run(rows);
  assert.equal(result.records.length,20);assert.equal(result.qrPayloads.length,20);
  assert.deepEqual(saves.map(record=>record.recordId),rows.map(r=>r['Asset ID']));
});
