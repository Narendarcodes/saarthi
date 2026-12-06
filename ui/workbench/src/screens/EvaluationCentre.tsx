import {Link} from '@astryxdesign/core/Link';
import {Spinner} from '@astryxdesign/core/Spinner';
import {useSnapshot} from '../data/useSnapshot';
import {AreaReview, useCorridor} from './AreaReview';
import '../review/w1.css';
import '../review/w4.css';

/** Evaluation Centre: every check by area, from the engine (live) or its last export. No sample data. */
export function EvaluationCentre(_: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useCorridor();
  if (snapshot || corridor) return <AreaReview snapshot={snapshot} corridorOverride={corridor} />;
  if (!loaded) return <Spinner label="Loading checks" />;
  return (
    <div className="hy-w4 hy-w1">
      <h2>Evaluation Centre</h2>
      <p className="hy-w1__muted">No review results for this project yet. <Link href="#/help#setup">How to add a project</Link></p>
    </div>
  );
}
