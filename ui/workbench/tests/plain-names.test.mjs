import test from 'node:test';
import assert from 'node:assert/strict';
import {plainParam, plainText} from '../server/plain-names.mjs';

test('parameter codes read as plain names', () => {
  assert.equal(plainParam('pavement.growth.bus'), 'Bus growth rate');
  assert.equal(plainParam('pavement.growth.2axle'), '2-axle truck growth rate');
  assert.equal(plainParam('pavement.design_period'), 'Design period (years)');
  assert.equal(plainParam('pavement.ldf'), 'Lane distribution factor (LDF)');
  assert.equal(plainParam('pavement.msa.2axle.2029'), '2-axle truck MSA (2029)');
  assert.equal(plainParam('VDF.lcv'), 'LCV VDF');
  assert.equal(plainParam('Count location.msa'), 'Location used for the MSA table');
});

test('codes inside an Ask line are replaced, numbers and pages untouched', () => {
  assert.equal(
    plainText('Count location.msa (T2P-03): VDF.bus is 0.017 vs 6.528 [Pavement Design Report p.15]'),
    'Location used for the MSA table (T2P-03): Bus VDF is 0.017 vs 6.528 [Pavement Design Report p.15]',
  );
  assert.equal(plainText('No codes here, 4.2.2 stays.'), 'No codes here, 4.2.2 stays.');
});
