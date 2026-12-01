import fs from "node:fs";

export function loadState(statePath) {
  if (!fs.existsSync(statePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

export function createStateSkeleton({ manifestName, source, nextIndex, notes = [] }) {
  const now = new Date().toISOString();
  return {
    manifestName,
    source,
    nextIndex,
    createdAt: now,
    updatedAt: now,
    notes,
    completed: [],
    failed: []
  };
}

export function markStateUpdated(state) {
  return {
    ...state,
    updatedAt: new Date().toISOString()
  };
}
