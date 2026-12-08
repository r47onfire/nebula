import { describe, expect, test } from "bun:test";
import {
    alt,
    AmbiguousError,
    applyGrammarPatches,
    defineGrammar,
    headOf,
    ignored,
    kw,
    LastAltError,
    lit,
    mapCombinator,
    NoAltError,
    NoRuleError,
    op,
    opt,
    parseToCST,
    regex,
    rule,
    RuleExistsError,
    seq,
    type Grammar,
    type PatchOp,
} from "../src";

const T = new URL("T:");

const parses = (grammar: Grammar<any>, start: string, text: string) =>
    parseToCST(text, T, 0, start, grammar, "exprs");
const parsesFully = (grammar: Grammar<any>, start: string, text: string) => {
    const cst = parses(grammar, start, text);
    expect(JSON.stringify(cst)).not.toContain('"errorExpected"');
    expect(cst.span.end).toBe(text.length);
    return cst;
};
const parsesPartly = (grammar: Grammar<any>, start: string, text: string) => {
    const cst = parses(grammar, start, text);
    // a failed start rule surfaces as a recovery node, not a short span
    expect(JSON.stringify(cst)).toContain('"errorExpected"');
    return cst;
};
const typesIn = (node: any, into = new Set<string>()): Set<string> => {
    into.add(node.type);
    for (const child of node.children ?? []) typesIn(child, into);
    return into;
};

const base = defineGrammar({
    main: { def: rule("expr") },
    expr: { def: alt(rule("num"), rule("word")) },
    num: { def: regex(/[0-9]+/) },
    word: { def: regex(/[a-z]+/) },
    ops: { def: alt(op("operator", "&&"), kw("operator", "and")) },
    wrapped: { def: alt(seq(ignored(lit("~")), rule("num")), rule("word")) },
});

describe("headOf", () => {
    test("sees through wrappers and into sequences", () => {
        expect(headOf(rule("num"))).toEqual(rule("num"));
        expect(headOf(ignored(rule("num")))).toEqual(rule("num"));
        expect(headOf(seq(ignored(lit("~")), rule("num")))).toEqual(lit("~"));
        expect(headOf(seq(rule("num"), lit("!")))).toEqual(rule("num"));
        expect(headOf(alt(rule("num"), rule("word"))).op).toBe("alternatives");
    });
});

describe("alternative operations", () => {
    test("addAlt by rule selector, append by default", () => {
        const patched = applyGrammarPatches(base, [
            { op: "addRule", name: "bool", entry: { def: regex(/YES|NO/) } },
            {
                op: "addAlt",
                rule: "expr",
                target: { rule: "word" },
                body: rule("bool"),
            },
        ]);
        expect(typesIn(parsesFully(patched, "expr", "YES"))).toContain("bool");
        const appended = applyGrammarPatches(base, [
            { op: "addRule", name: "bool", entry: { def: regex(/YES|NO/) } },
            { op: "addAlt", rule: "expr", body: rule("bool") },
        ]);
        expect(typesIn(parsesFully(appended, "expr", "YES"))).toContain("bool");
        // the base grammar is untouched
        expect((base.expr.def as any).options).toHaveLength(2);
    });
    test("removeAlt by payload removes one spelling", () => {
        const patched = applyGrammarPatches(base, [
            { op: "removeAlt", rule: "ops", target: { payload: "and" } },
        ]);
        parsesFully(patched, "ops", "&&");
        parsesPartly(patched, "ops", "and");
    });
    test("payload matches through a sequence head", () => {
        const patched = applyGrammarPatches(base, [
            { op: "removeAlt", rule: "wrapped", target: { payload: "~" } },
        ]);
        parsesPartly(patched, "wrapped", "~42");
        parsesFully(patched, "wrapped", "abc");
    });
    test("overrideAlt replaces the selected alternative", () => {
        const patched = applyGrammarPatches(base, [
            {
                op: "overrideAlt",
                rule: "ops",
                target: { payload: "&&" },
                body: op("operator", "&&&"),
            },
        ]);
        parsesFully(patched, "ops", "&&&");
        parsesPartly(patched, "ops", "&&");
    });
    test("selectors are one-or-die", () => {
        expect(() =>
            applyGrammarPatches(base, [
                { op: "removeAlt", rule: "expr", target: { kind: "rule" } },
            ]),
        ).toThrow(AmbiguousError);
        expect(() =>
            applyGrammarPatches(base, [
                {
                    op: "removeAlt",
                    rule: "expr",
                    target: { payload: "zzz" },
                },
            ]),
        ).toThrow(NoAltError);
        expect(() =>
            applyGrammarPatches(base, [
                {
                    op: "removeAlt",
                    rule: "ops",
                    target: { payload: "and" },
                },
                { op: "removeAlt", rule: "ops", target: { payload: "&&" } },
            ]),
        ).toThrow(LastAltError);
    });
});

describe("rule operations", () => {
    test("add / override / remove with strict preconditions", () => {
        expect(() =>
            applyGrammarPatches(base, [
                { op: "addRule", name: "num", entry: { def: lit("x") } },
            ]),
        ).toThrow(RuleExistsError);
        expect(() =>
            applyGrammarPatches(base, [
                {
                    op: "overrideRule",
                    name: "nope",
                    entry: { def: lit("x") },
                },
            ]),
        ).toThrow(NoRuleError);
        const noWord = applyGrammarPatches(base, [
            { op: "removeAlt", rule: "expr", target: { rule: "word" } },
            { op: "removeRule", name: "word" },
        ]);
        parsesPartly(noWord, "expr", "abc");
        parsesFully(noWord, "expr", "42");
    });
    test("overrideAttrs replaces metadata only", () => {
        type Meta = { flag?: boolean };
        const g = defineGrammar<Meta>({
            a: { def: lit("a"), flag: false },
        });
        const patched = applyGrammarPatches(g, [
            { op: "overrideAttrs", name: "a", attrs: { flag: true } },
        ]);
        expect(patched.a!.flag).toBe(true);
        expect(patched.a!.def).toBe(g.a!.def);
    });
});

describe("insertAbove and mapCombinator", () => {
    const chain = defineGrammar({
        top: { def: rule("mid") },
        mid: { def: seq(rule("leaf"), lit("!")) },
        leaf: { def: regex(/[a-z]+/) },
    });
    test("references are rewritten except in the rule itself", () => {
        const patched = applyGrammarPatches(chain, [
            {
                op: "insertAbove",
                above: "mid",
                name: "upper",
                entry: { def: seq(rule("mid"), opt(lit("?"))) },
            },
        ]);
        expect(JSON.stringify(patched.top.def)).toContain('"name":"upper"');
        expect(patched.mid.def).toBe(chain.mid.def);
        parsesFully(patched, "top", "abc!");
        parsesFully(patched, "top", "abc!?");
    });
    test("mapCombinator rewrites nested rule references", () => {
        const def = seq(rule("a"), rule("wrap", rule("a")));
        const out = mapCombinator(def, (n) =>
            n.op === "rule" && n.name === "a" ? { ...n, name: "b" } : n,
        );
        expect(JSON.stringify(out)).not.toContain('"name":"a"');
        expect(JSON.stringify(out).match(/"name":"b"/g)).toHaveLength(2);
        // the original is untouched
        expect(JSON.stringify(def).match(/"name":"a"/g)).toHaveLength(2);
    });
    test("PatchOp is exported for consumers", () => {
        const ops: PatchOp[] = [{ op: "removeRule", name: "word" }];
        expect(ops).toHaveLength(1);
    });
});
