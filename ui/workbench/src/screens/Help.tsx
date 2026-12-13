/**
 * Help: how to use the review workbench (owner 6 Dec 10:39 IST: product screens carry only what is needed;
 * guidance lives here). Sections are linkable: #/help#setup, #/help#timeline, #/help#decisions.
 */
import {useEffect} from 'react';
import '../review/help.css';

const KEYS: [string, string][] = [
  ['Ctrl or Cmd + scroll', 'Zoom in or out at the pointer'],
  ['Drag the tracks', 'Pan along the corridor'],
  ['Shift + scroll', 'Pan along the corridor'],
  ['Drag the blue handle or the Km ruler', 'Move the playhead'],
  ['Alt while dragging the playhead', 'Place it freely (no snapping)'],
  ['Double-click', 'Zoom in at the pointer; on a finding, frame it'],
  ['Click a finding', 'Open it'],
  ['Drag the overview window', 'Jump to another part of the corridor'],
  ['Esc while dragging', 'Cancel the drag'],
  ['← and →', 'Move the playhead 100 m (Shift: 1 km)'],
  ['+ and −', 'Zoom in or out'],
  ['0', 'Fit the whole corridor'],
  ['Home and End', 'Playhead to the start or end'],
];

const DECISIONS: [string, string][] = [
  ['Accept as observation', 'Locks the finding. Its wording goes into the observation letter.'],
  ['Not applicable', 'The check does not apply to this project. A note is required.'],
  ['Disagree', 'The result is wrong. A note is required, and it is used to improve the check.'],
  ['Needs site verification', 'Keeps the finding open until it is checked on site.'],
];

const STATUS: [string, string][] = [
  ['Failed', 'The values do not agree, or do not meet the cited clause.'],
  ['Needs review', 'The check could not decide on its own. Look at the source pages.'],
  ['Inconclusive', 'Some input was missing or unreadable.'],
  ['Passed', 'The values agree.'],
  ['Not checked', 'Outside automated coverage. Review manually.'],
];

export function Help() {
  useEffect(() => {
    const id = window.location.hash.split('#')[2];
    if (id) document.getElementById(id)?.scrollIntoView({block: 'start'});
  }, []);
  return (
    <article className="hy-help" aria-labelledby="hy-help-title">
      <h1 id="hy-help-title">Help</h1>

      <nav className="hy-help__toc" aria-label="On this page">
        <a href="#/help#setup">Add a project</a>
        <a href="#/help#review">Review a project</a>
        <a href="#/help#decisions">Decisions</a>
        <a href="#/help#timeline">Corridor timeline</a>
        <a href="#/help#status">Status words</a>
        <a href="#/help#data">Your data</a>
      </nav>

      <section id="setup">
        <h2>Add a project</h2>
        <ol>
          <li>On Projects, choose New project and enter the name, NH number, state and design chainage.</li>
          <li>Enter the folder on this machine that holds the DPR PDFs and choose Import and classify.</li>
          <li>Check the type Saarthi gave each document. It shows the title words and page it went by. Change any that are wrong; every change is logged.</li>
          <li>When the badge reads Complete (every document classified and a main report present), checks can run.</li>
        </ol>
      </section>

      <section id="knowledge-base">
        <h2>Standards and rules</h2>
        <ul>
          <li>An Admin imports IRC or MoRTH standards from a PDF on this machine. The edition printed in the PDF must match the one entered.</li>
          <li>Each standard says what Saarthi read (clauses, tables, equations) and what it did not (figures, charts, scanned pages). Values in figures need an expert.</li>
          <li>Codes the DPR cites that are not in the library are listed; checks that rely on them can't be confirmed yet.</li>
          <li>A rule's Passed or Failed counts only after an Admin confirms it. Reject needs a reason.</li>
          <li>EPC Schedules A to D are project documents, not standards, so they stay with the project.</li>
        </ul>
      </section>

      <section id="settings">
        <h2>Settings</h2>
        <ul>
          <li>Open <b>Settings</b> from the bottom of the sidebar. It opens over the screen you are on; close it with ✕, Esc or a click outside.</li>
          <li><b>General</b>: Appearance (Light, Dark or System), Font size (the assistant's conversation text only) and Answer view (Compact keeps the worked steps folded under each answer; Normal shows them).</li>
          <li>Settings are saved on this machine for everyone who uses it. If another window changed a setting first, Saarthi shows the latest value instead of overwriting it.</li>
          <li>Sign out is at the bottom of the sidebar, under your name.</li>
        </ul>
      </section>

      <section id="roles">
        <h2>Sign-in and roles</h2>
        <ul>
          <li>Admin: sets up models, imports standards, confirms or rejects rules, and reviews.</li>
          <li>Reviewer: reviews projects, records decisions and drafts letters.</li>
          <li>Each account has a username, an email and a display name. Sign in with your <b>username or email</b> (capital letters don't matter) and your password. The display name is what the review log and the sidebar show.</li>
          <li>Accounts live on this machine only. To add one, the Admin runs <code>node ui/workbench/server/auth.mjs add --username asha --email asha@example.org --name "Asha Rao" --role admin</code> (or <code>--role reviewer</code>) and types the password (at least 10 characters). Running it again with the same username replaces that account. Sign-in turns on with the first account.</li>
          <li>Sessions end after 12 hours or when the server restarts. Five wrong passwords lock that account for 5 minutes.</li>
        </ul>
      </section>

      <section id="review">
        <h2>Review a project</h2>
        <ol>
          <li><b>Overview</b> says what the DPR is, which documents it was read from, the main results and your numbered to-do list.</li>
          <li><b>Evaluation Centre</b> lists every check by area. Open a finding to see both source pages side by side.</li>
          <li><b>By chainage</b> (a tab of the Evaluation Centre) places findings at the chainage their source states. Findings without one are listed as project-wide.</li>
          <li>Record a decision on each finding.</li>
          <li><b>Register</b> collects the draft observations. Export to Excel or PDF.</li>
          <li><b>Observation letter</b> is built from accepted findings only.</li>
        </ol>
        <p>Every value has a page chip. Click it to open the source page.</p>
      </section>

      <section id="decisions">
        <h2>Decisions</h2>
        <dl>{DECISIONS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p>To change an accepted finding, unlock it and give a reason. Every change is kept in the history.</p>
      </section>

      <section id="timeline">
        <h2>Corridor timeline</h2>
        <p>Chainage runs left to right. Each row is a document; the blue line is the playhead. The table under the timeline shows what each document says at the playhead.</p>
        <table className="hy-help__keys">
          <thead><tr><th scope="col">Action</th><th scope="col">Result</th></tr></thead>
          <tbody>{KEYS.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody>
        </table>
        <p>The playhead snaps to finding edges and structures as you drag. The same timeline appears at the bottom of every finding.</p>
      </section>

      <section id="status">
        <h2>Status words</h2>
        <dl>{STATUS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p>Severity is proposed from the governing IRC code. The reviewing officer confirms it.</p>
      </section>

      <section id="data">
        <h2>Your data</h2>
        <p>Reports and officer decisions are stored in the review database on the server that runs Saarthi. This development build sends Ask questions to a hosted model; production uses a local model. The assistant answers only from the project's reports and IRC codes, and marks anything without a source as Unverified. The language model never guesses calculations: it calls Saarthi’s deterministic calculators for every figure, then reads, compares and explains the results.</p>
      </section>
    </article>
  );
}
