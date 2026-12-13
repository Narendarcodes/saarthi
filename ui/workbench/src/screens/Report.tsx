import {RegisterW5} from './RegisterW5';
import {LetterW6} from './LetterW6';
import {hrefFor} from '../routes';

/** Report (owner 10 Dec 03:03): the observation register and the letter built from it, one screen, two tabs. */
export function Report({projectId, tab}: {projectId: string; tab: 'register' | 'letter'}) {
  const href = (screen: 'register' | 'letter') => hrefFor({kind: 'project', projectId, screen});
  return (
    <div className="hy-report">
      <nav className="hy-w5-tabs hy-report__tabs" aria-label="Report">
        <a href={href('register')} aria-current={tab === 'register' ? 'page' : undefined} data-active={tab === 'register' || undefined}>Observations</a>
        <a href={href('letter')} aria-current={tab === 'letter' ? 'page' : undefined} data-active={tab === 'letter' || undefined}>Letter</a>
      </nav>
      {tab === 'letter' ? <LetterW6 projectId={projectId} /> : <RegisterW5 projectId={projectId} />}
    </div>
  );
}
