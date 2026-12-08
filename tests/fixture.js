// Small made-up comp for tests: 24 heats (Smooth 1-12, Rhythm 13-24), 24 students, 6 pros. No real names.
function sampleComp() {
  const pros = Array.from({ length: 6 }, (_, i) => ({ id: "p" + (i + 1), name: "Sample Pro " + (i + 1) }));
  const students = Array.from({ length: 24 }, (_, i) => ({ id: "s" + (i + 1), name: "Sample Student " + String(i + 1).padStart(2, "0"), level: "", proId: pros[i % 6].id, code: "CODE" + String(i + 1).padStart(2, "0") }));
  const smooth = ["Waltz", "Tango", "Foxtrot", "Viennese Waltz"], rhythm = ["Cha Cha", "Rumba", "East Coast Swing", "Bolero", "Mambo"];
  const heats = students.map((s, i) => {
    const minute = 1170 + i * 2, p = pros[i % 6];
    return { n: i + 1, style: i < 12 ? "Smooth" : "Rhythm", dance: (i < 12 ? smooth : rhythm)[i % (i < 12 ? 4 : 5)], level: "", age: "", session: 0, minute, time: `${Math.floor(minute / 60 - 12)}:${String(minute % 60).padStart(2, "0")} PM`,
      entries: [{ studentId: s.id, proId: p.id, couple: 101 + i, level: "Closed", lead: p.name, follow: s.name }] };
  });
  return { comp: { name: "Sample Comp", subtitle: "", date: "", venue: "", isExample: true }, heatMinutes: 2, pros, students, heats, breaks: [],
    schedule: [], events: [{ title: "Smooth", time: "7:30 PM", minute: 1170, from: 1, to: 12 }, { title: "Rhythm", time: "7:54 PM", minute: 1194, from: 13, to: 24 }] };
}
module.exports = { sampleComp };
