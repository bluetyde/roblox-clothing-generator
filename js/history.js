// Undo and redo over snapshots of the project. No DOM here.
//
//   const h = RCG.history.create(project);
//   h.push(project, "colour:L3");   // after a change; the same key again within 600 ms joins the same step
//   project = h.undo() || project;
(function (RCG) {
  "use strict";

  const LIMIT = 100, JOIN_MS = 600;

  // A copy that shares the (never edited) picture strings instead of copying them again.
  const snapshot = project => ({ ...JSON.parse(JSON.stringify({ ...project, images: undefined })), images: { ...project.images } });
  const same = (a, b) => JSON.stringify({ ...a, images: Object.keys(a.images) }) === JSON.stringify({ ...b, images: Object.keys(b.images) });

  function create(project, { limit = LIMIT, joinMs = JOIN_MS, now = Date.now } = {}) {
    let steps = [snapshot(project)], at = 0, lastKey = null, lastTime = 0;
    return {
      /** Record the project after a change. A key repeated soon after merges into the previous step. */
      push(project, key = null) {
        const t = now();
        if (same(steps[at], project)) return false;
        const join = key !== null && key === lastKey && t - lastTime < joinMs && at > 0;
        lastKey = key;
        lastTime = t;
        steps.length = at + 1;
        if (join) steps[at] = snapshot(project);
        else {
          steps.push(snapshot(project));
          if (steps.length > limit + 1) steps.shift();
          at = steps.length - 1;
        }
        return true;
      },
      undo() { lastKey = null; return at > 0 ? snapshot(steps[--at]) : null; },
      redo() { lastKey = null; return at < steps.length - 1 ? snapshot(steps[++at]) : null; },
      canUndo: () => at > 0,
      canRedo: () => at < steps.length - 1,
      size: () => steps.length,
    };
  }

  RCG.history = { LIMIT, create };
})(globalThis.RCG || (globalThis.RCG = {}));
