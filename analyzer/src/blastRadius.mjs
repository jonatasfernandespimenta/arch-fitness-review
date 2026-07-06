export function computeBlastRadius(graph, changedFiles) {
  // reverse graph: dep -> [dependents]
  const reverse = new Map();
  for (const [file, deps] of Object.entries(graph)) {
    for (const dep of deps) {
      if (!reverse.has(dep)) reverse.set(dep, []);
      reverse.get(dep).push(file);
    }
  }
  return changedFiles.map((file) => {
    const seen = new Set([file]); // mark origin visited so a cycle back to it isn't counted
    const stack = [file];
    while (stack.length) {
      const cur = stack.pop();
      for (const dependent of reverse.get(cur) ?? []) {
        if (!seen.has(dependent)) { seen.add(dependent); stack.push(dependent); }
      }
    }
    return { file, dependents: seen.size - 1 }; // exclude the origin file itself
  });
}
