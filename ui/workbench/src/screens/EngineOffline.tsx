/** Shown when a screen needs the running review engine and it is not reachable. */
export function EngineOffline({what}: {what: string}) {
  return <p className="hy-eng__muted">The review engine is not running, so {what} can't be shown. <a href="#/help#setup">How to start it</a></p>;
}
