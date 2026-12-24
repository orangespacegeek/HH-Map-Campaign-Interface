// Serializes Calth saves so a finished write cannot replace a newer edit.
// Approach notes: https://github.com/orangespacegeek/HH-Map-Campaign-Interface/blob/main/docs/calth-frontend.md

export function createSaveQueue() {
  let seq = 0;
  let chain = Promise.resolve();
  return {
    markEdit() {
      seq += 1;
      return seq;
    },
    current() {
      return seq;
    },
    enqueue(task) {
      const run = chain.then(task, task);
      chain = run.then(() => {}, () => {});
      return run;
    }
  };
}

export function shouldApplySave(startedSeq, currentSeq) {
  return startedSeq === currentSeq;
}

export function cloneState(state) {
  return structuredClone(state);
}
