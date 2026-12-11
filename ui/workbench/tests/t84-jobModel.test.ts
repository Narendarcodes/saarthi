import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jobKey, jobLine, jobsUrl, type Job} from '../src/setup/jobModel.ts';

const j = (o: Partial<Job>): Job => ({id: 'x', state: 'running', progress: 0, message: null, ...o});
test('job lines', () => {
  assert.equal(jobLine(j({message: '1 of 3: v1.pdf'})).label, 'Importing 1 of 3: v1.pdf');
  assert.equal(jobLine(j({cancel_requested: true})).label, 'Cancelling…');
  assert.equal(jobLine(j({state: 'queued'})).done, false);
  assert.deepEqual(jobLine(j({state: 'done', result: {documents: [{file: 'a.pdf'}, {file: 'b.pdf', error: 'could not read PDF'}]}})).errors, ['b.pdf: could not read PDF']);
  assert.match(jobLine(j({state: 'cancelled'})).label, /not saved/);
  assert.deepEqual(jobLine(j({state: 'failed', message: 'OSError: x'})).errors, ['OSError: x']);
  assert.equal(jobLine(null).done, true);
});
test('urls and storage key are project-scoped', () => {
  assert.equal(jobsUrl('NH 1'), '/api/dpr/p/NH%201/jobs');
  assert.equal(jobsUrl('A', 'id', true), '/api/dpr/p/A/jobs/id/cancel');
  assert.notEqual(jobKey('A'), jobKey('B'));
});
