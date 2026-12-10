import {Badge} from '@astryxdesign/core/Badge';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {HStack} from '@astryxdesign/core/HStack';
import {Link} from '@astryxdesign/core/Link';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {Spinner} from '@astryxdesign/core/Spinner';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {fmtKm} from '../corridor/liveCorridor';
import {useLocalData} from '../data/useLocalData';
import type {ProjectSummary} from '../data/projects';
import {hrefFor} from '../routes';
import {HighwayScene} from '../welcome/HighwayScene';
import {HalftoneShader} from '../brand/HalftoneShader';

/**
 * Projects = welcome screen. Every number comes from the local engine outputs (useLocalData):
 * no sample rows (owner 5 Dec 21:36). With no data the page says how to add a project.
 */
function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const STATUS_VARIANT = {'Fix before approval': 'warning', 'Ready for decision': 'success', 'No checks yet': 'neutral'} as const;

function Stat({label, value, hint}: {label: string; value: string; hint?: string}) {
  return (
    <Card padding={3}>
      <VStack gap={1}>
        <Text type="supporting" color="secondary">{label}</Text>
        <Text size="2xl" weight="semibold" hasTabularNumbers>{value}</Text>
        {hint ? <Text type="supporting" color="secondary">{hint}</Text> : null}
      </VStack>
    </Card>
  );
}

function ProjectCard({p}: {p: ProjectSummary}) {
  const go = (screen: 'home' | 'evaluation-centre' | 'corridor') => hrefFor({kind: 'project', projectId: p.id, screen});
  const open = p.tally.Failed + p.tally['Needs review'];
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={3}>
          <VStack gap={0.5}>
            <Link href={go('home')}><Text size="lg" weight="semibold">{p.name}</Text></Link>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {p.extent ? `Km ${fmtKm(p.extent.from)} to ${fmtKm(p.extent.to)} · ${(p.extent.to - p.extent.from).toFixed(3)} km · ` : ''}
              {p.docs.length} document{p.docs.length === 1 ? '' : 's'} read
            </Text>
          </VStack>
          <Badge label={p.status} variant={STATUS_VARIANT[p.status]} />
        </HStack>
        {p.strip ? (
          <VStack gap={1}>
            <span className="hy-strip hy-strip--wide" role="img" aria-label={`Corridor checks along the highway: ${p.strip.filter(s => s !== 'ok').length} of ${p.strip.length} stretches need attention`}>
              {p.strip.map((s, i) => <i key={i} data-r={s} />)}
            </span>
            <HStack hAlign="between"><Text type="supporting" color="secondary" hasTabularNumbers>{fmtKm(p.extent!.from)}</Text><Text type="supporting" color="secondary" hasTabularNumbers>{fmtKm(p.extent!.to)}</Text></HStack>
          </VStack>
        ) : null}
        <ProgressBar label={`Checks passed ${p.readiness.pct}%`} value={p.readiness.pct} hasValueLabel />
        <HStack gap={4} vAlign="center" hAlign="between">
          <Text hasTabularNumbers>
            <strong>{p.tally.Failed}</strong> failed · <strong>{p.tally['Needs review']}</strong> need review · {p.tally["Couldn't confirm"]} couldn't confirm · {p.tally.Passed} passed
          </Text>
          <HStack gap={2}>
            <a className="hy-hw__btn hy-hw__btn--primary" href={go('evaluation-centre')}>{open ? `Review ${open} open` : 'Open review'}</a>
            {p.extent ? <a className="hy-hw__btn" href={go('corridor')}>By chainage</a> : null}
          </HStack>
        </HStack>
      </VStack>
    </Card>
  );
}

function EmptyProjects() {
  return (
    <Card padding={5}>
      <VStack gap={2}>
        <Heading level={2}>No projects yet</Heading>
        <Text color="secondary">Projects appear here once their DPR has been reviewed.</Text>
        <Link href="#/help#setup">How to add a project</Link>
      </VStack>
    </Card>
  );
}

export function ProjectsHome() {
  const {project, loaded} = useLocalData();
  const projects = project ? [project] : [];
  const first = projects[0];
  const open = projects.reduce((n, p) => n + p.tally.Failed + p.tally['Needs review'], 0);
  return (
    <VStack gap={4}>
      <HighwayScene>
        <HalftoneShader motif="rangoli" intensity={0.9} />
        <div className="hy-halftone-scrim">
          <p className="hy-hw__title">{greeting()}</p>
          <p className="hy-hw__sub">
            {first ? `${first.name} · ${open ? `${open} open check${open === 1 ? '' : 's'}` : 'nothing open'}` : 'No projects yet'}
          </p>
        </div>
        {first ? (
          <div className="hy-hw__actions">
            <a className="hy-hw__btn hy-hw__btn--primary" href={hrefFor({kind: 'project', projectId: first.id, screen: 'evaluation-centre'})}>Continue review</a>
            {first.extent ? <a className="hy-hw__btn" href={hrefFor({kind: 'project', projectId: first.id, screen: 'corridor'})}>Open corridor</a> : null}
          </div>
        ) : null}
      </HighwayScene>
      <div className="hy-dash-logo"><img src="/brand/saarthi-logo.png" alt="Saarthi" /></div>
      <Heading level={1}>Projects</Heading>
      {!loaded ? <Spinner label="Loading projects" /> : projects.length === 0 ? <EmptyProjects /> : (
        <>
          <div className="hy-stat-grid">
            <Stat label="Projects" value={String(projects.length)} />
            <Stat label="Open checks" value={String(open)} hint="Failed or need review" />
            <Stat label="Failed" value={String(projects.reduce((n, p) => n + p.tally.Failed, 0))} />
            <Stat label="Corridor" value={first?.extent ? `${(first.extent.to - first.extent.from).toFixed(1)} km` : '—'} hint={first?.extent ? 'From Schedule B' : 'Not available'} />
          </div>
          {projects.map(p => <ProjectCard key={p.id} p={p} />)}
        </>
      )}
    </VStack>
  );
}
