const STOPWORDS = new Set(['get','set','the','and','for','with','from','to','of','a','is']);

function tokens(name) {
  return name
    .replace(/^[A-Za-z]+\./, '')          // drop Class. prefix
    .replace(/([a-z])([A-Z])/g, '$1 $2')  // split camelCase
    .toLowerCase().split(/[^a-z0-9]+/)
    .filter(t => t.length >= 3 && !STOPWORDS.has(t));
}

export function computeDelta({ base, head, churn = {}, changed = [] }) {
  const baseFn = new Map(base.functions.map(f => [`${f.file}#${f.name}`, f]));
  const baseByName = new Map();
  for (const f of base.functions) baseByName.set(f.name, f);

  const increased = [];
  for (const f of head.functions) {
    const b = baseFn.get(`${f.file}#${f.name}`);
    if (b && f.cc > b.cc) increased.push({ file: f.file, name: f.name, before: b.cc, after: f.cc });
  }

  const baseCycleKeys = new Set(base.cycles.map(c => [...c].sort().join('|')));
  const newCycles = head.cycles.filter(c => !baseCycleKeys.has([...c].sort().join('|')));

  const baseViol = new Set(base.boundaryViolations.map(v => `${v.from}->${v.to}`));
  const newViol = head.boundaryViolations.filter(v => !baseViol.has(`${v.from}->${v.to}`));

  const baseMod = new Map(base.modules.map(m => [m.source, m]));
  const msWorsened = [], instRise = [];
  for (const m of head.modules) {
    const b = baseMod.get(m.source);
    if (b && m.distance > b.distance + 1e-9) msWorsened.push({ source: m.source, before: b.distance, after: m.distance });
    if (b && m.instability > b.instability + 1e-9) instRise.push({ source: m.source, before: b.instability, after: m.instability });
  }

  const baseCoh = new Map(base.cohesion.map(c => [`${c.file}#${c.class}`, c]));
  const cohWorsened = [];
  for (const c of head.cohesion) {
    const b = baseCoh.get(`${c.file}#${c.class}`);
    if (b && c.lcom4 > b.lcom4) cohWorsened.push({ class: c.class, file: c.file, before: b.lcom4, after: c.lcom4 });
  }

  const baseDup = new Set(base.duplication.map(d => [...d.files].sort().join('|')));
  const newDup = head.duplication.filter(d => !baseDup.has([...d.files].sort().join('|')));

  const ccByFile = new Map();
  for (const f of head.functions) ccByFile.set(f.file, Math.max(ccByFile.get(f.file) ?? 0, f.cc));
  const hotspots = Object.entries(churn)
    .map(([file, count]) => ({ file, churn: count, cc: ccByFile.get(file) ?? 0 }))
    .filter(h => h.cc > 0)
    .sort((a, b) => (b.churn * b.cc) - (a.churn * a.cc));

  const changedSet = new Set(changed);
  const existingHead = head.functions.filter(f => baseByName.has(f.name));
  const shortlist = [];
  for (const f of head.functions) {
    if (!changedSet.has(f.file) || baseByName.has(f.name)) continue; // must be new
    const fTokens = new Set(tokens(f.name));
    // candidates must be functions that already existed in base—signal is recreated logic, not new-vs-new
    const candidates = existingHead
      .filter(o => o.file !== f.file && tokens(o.name).some(t => fTokens.has(t)))
      .slice(0, 5)
      .map(o => ({ file: o.file, name: o.name, signature: o.signature }));
    if (candidates.length) shortlist.push({ new: { file: f.file, name: f.name, signature: f.signature }, candidates });
  }

  return {
    complexity: { increased },
    cycles: { new: newCycles, existing: base.cycles.length },
    boundaryViolations: { new: newViol },
    mainSequence: { worsened: msWorsened, modules: head.modules },
    coupling: { instabilityIncreased: instRise },
    cohesion: { worsened: cohWorsened },
    duplication: { new: newDup },
    blastRadius: head.blastRadius,
    hotspots,
    conascence: head.conascence,
    semanticDupShortlist: shortlist,
  };
}
