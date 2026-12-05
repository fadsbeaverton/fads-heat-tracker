// Run: node tests/alerts.test.js   (pure rule tests; no data files needed)
const assert = require("assert");
const { alertHeats, alertText } = require("../alerts");
const mk = (arr) => arr.map(([n, minute, extra]) => ({ n, minute, ...(extra || {}) }));
const ns = (arr) => alertHeats(mk(arr)).map((a) => a.n);
const t = (name, fn) => { fn(); console.log("ok", name); };

// Trophy Ball, Chris Gee: 5 @ 7:38, 17 @ 8:11, 20 @ 8:20, 23 @ 8:30
t("Chris Gee: only Heat 5", () => assert.deepStrictEqual(ns([[5, 1178], [17, 1211], [20, 1220], [23, 1230]]), [5]));
t("first heat always alerts", () => assert.deepStrictEqual(ns([[1, 1170]]), [1]));
t("exactly 60 min gap does NOT alert", () => assert.deepStrictEqual(ns([[5, 1178], [17, 1238]]), [5]));
t("61 min gap alerts", () => assert.deepStrictEqual(ns([[5, 1178], [17, 1239]]), [5, 17]));
t("chain: gap is from the previous heat, not the first", () => assert.deepStrictEqual(ns([[1, 600], [2, 650], [3, 705], [4, 770]]), [1, 4]));
t("unsorted input is handled", () => assert.deepStrictEqual(ns([[23, 1230], [5, 1178], [17, 1300]]), [5, 17]));
t("a maybe heat counts for the gap but never alerts", () => assert.deepStrictEqual(ns([[5, 1178, { maybe: true }], [17, 1300]]), [17]));
t("maybe heat suppresses a following close heat", () => assert.deepStrictEqual(ns([[1, 600], [2, 700, { maybe: true }], [3, 740]]), [1]));
t("new day resets: first heat of each day alerts", () => assert.deepStrictEqual(ns([[1, 1170, { day: "Fri" }], [2, 1180, { day: "Fri" }], [3, 540, { day: "Sat" }], [4, 550, { day: "Sat" }]]), [1, 3]));
t("heats without a time are ignored", () => assert.deepStrictEqual(ns([[1, null], [2, 600]]), [2]));
t("no heats", () => assert.deepStrictEqual(ns([]), []));
t("copy", () => assert.strictEqual(alertText(17, "Bolero", "8:23 PM"), "Heat 17 - Bolero at about 8:23pm. Head to the ballroom."));
console.log("ALL RULE TESTS PASSED");
