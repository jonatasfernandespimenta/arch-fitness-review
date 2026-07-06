export function mergeMainSequence(modules, abstractnessByFile) {
  return modules.map((m) => {
    const abstractness = abstractnessByFile.get(m.source) ?? 0;
    const distance = Math.abs(abstractness + m.instability - 1);
    return { ...m, abstractness, distance };
  });
}
