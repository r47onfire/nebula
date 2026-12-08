import { isArray } from "lib0/array";
import { GrammarCombinator, opDefs } from "./combinator";
import type { Grammar, GrammarEntry } from "./grammar";
import { walkCombinator, type CombinatorWalker } from "./walk";

type AnyCombinator = GrammarCombinator<any, any>;
type AnyEntry = GrammarEntry<any, any>;

/**
 * Selects one alternative of a rule's main choice, for the alternative patch
 * operations. A selector must match exactly one alternative (zero matches and
 * multiple matches are both errors) so a patch can never silently land on the
 * wrong alternative when the grammar shifts under it. (There is no merging of
 * conflicting patches -- if two syntax extensions conflict, an error is
 * thrown.)
 *
 * - `rule`: the alternative's head (see {@link headOf}) is a reference to the
 *   named rule. Covers the common case of a choice between sub-rules.
 * - `kind`: the alternative's own combinator operation, e.g. `"sequence"` or
 *   `"joined"`. Covers structured alternatives, such as one arm of a precedence
 *   construction.
 * - `payload`: the alternative's head matches the given text (a literal's pattern
 *   or regex source, one of a keyword's options, an operator symbol, etc.).
 *   Covers choices between spellings.
 */
export type AltSelector =
    { rule: string } | { kind: string } | { payload: string };

/**
 * One recorded grammar modification, in the Rats! style: a closed set of
 * operations over rule definitions and the alternatives of a rule's main
 * choice. Applying a list of operations to a grammar produces a new grammar and
 * leaves the original untouched, so the same list can be applied again to
 * another grammar.
 */
export type PatchOp<R extends string = string, M = unknown> =
    /** Define a new rule; it must not exist yet. */
    | { op: "addRule"; name: R; entry: GrammarEntry<R, M> }
    /** Replace an existing rule's entry outright. */
    | { op: "overrideRule"; name: R; entry: GrammarEntry<R, M> }
    /** Remove a rule entirely. */
    | { op: "removeRule"; name: R }
    /** Replace only a rule's metadata, leaving its definition as it is. */
    | { op: "overrideAttrs"; name: R; attrs: Partial<M> }
    /**
     * Insert a new alternative into a rule's main choice: before or after the
     * alternative the selector picks, or at the end if there is no selector. A
     * rule whose definition is not already a choice is treated as a choice of
     * one.
     */
    | {
          op: "addAlt";
          rule: R;
          body: GrammarCombinator<R, never>;
          target?: AltSelector;
          where?: "before" | "after";
      }
    /** Replace the selected alternative with a new one. */
    | {
          op: "overrideAlt";
          rule: R;
          target: AltSelector;
          body: GrammarCombinator<R, never>;
      }
    /** Remove the selected alternative (unless it is the last one). */
    | { op: "removeAlt"; rule: R; target: AltSelector }
    /**
     * Define a new rule directly above an existing one in a reference chain
     * (e.g. a new precedence level above an operand rule): every reference to
     * the existing rule in every _other_ rule's definition is rewritten to the
     * new rule, whose own definition reaches the existing rule as its fallback.
     * The existing rule's own definition -- including its self-references -- is
     * not rewritten.
     */
    | { op: "insertAbove"; above: R; name: R; entry: GrammarEntry<R, M> };

/** A failed grammar patch operation, with the rule it failed on. */
export class GrammarPatchError extends Error {
    constructor(
        readonly rule: string,
        readonly selector?: AltSelector,
    ) {
        super("patch error");
        this.name = this.constructor.name;
    }
}

export class RuleExistsError extends GrammarPatchError {}
export class NoRuleError extends GrammarPatchError {}
export class NoAltError extends GrammarPatchError {}
export class AmbiguousError extends GrammarPatchError {}
export class LastAltError extends GrammarPatchError {}

/**
 * The combinator a construct effectively starts with.
 */
export const headOf = (node: AnyCombinator): AnyCombinator => {
    const def = opDefs[node.op] as { head?: unknown };
    return typeof def.head === "function"
        ? (def.head as (n: AnyCombinator, r: typeof headOf) => AnyCombinator)(
              node,
              headOf,
          )
        : node;
};

const matchesSelector = (alt: AnyCombinator, sel: AltSelector): boolean => {
    if ("kind" in sel) return alt.op === sel.kind;
    const head = headOf(alt);
    if ("rule" in sel) return head.op === "rule" && head.name === sel.rule;
    const def = opDefs[head.op] as { matchesPayload?: unknown };
    return typeof def.matchesPayload === "function"
        ? (def.matchesPayload as (n: AnyCombinator, p: string) => boolean)(
              head,
              sel.payload,
          )
        : false;
};

/** The index of the one alternative a selector picks, or a thrown error. */
const findAlternative = (
    rule: string,
    alts: readonly AnyCombinator[],
    sel: AltSelector,
): number => {
    const matches: number[] = [];
    alts.forEach((alt, i) => {
        if (matchesSelector(alt, sel)) matches.push(i);
    });
    if (matches.length === 0) throw new NoAltError(rule, sel);
    if (matches.length > 1) throw new AmbiguousError(rule, sel);
    return matches[0]!;
};

/** A rule's main choice, as a list: a non-choice definition counts as one. */
const asAlternatives = (def: AnyCombinator): AnyCombinator[] =>
    def.op === "alternatives" ? [...def.options] : [def];

/** The definition for a modified main choice, in the original's shape. */
const fromAlternatives = (
    original: AnyCombinator,
    alts: AnyCombinator[],
): AnyCombinator => {
    if (original.op !== "alternatives" && alts.length === 1) return alts[0]!;
    return {
        op: "alternatives",
        options: alts,
        ...(original.op === "alternatives" && original.first
            ? { first: true }
            : {}),
    } as AnyCombinator;
};

/** Rebuild a combinator tree, applying `fn` to every node, children first. */
export const mapCombinator = (
    node: AnyCombinator,
    fn: (node: AnyCombinator) => AnyCombinator,
): AnyCombinator => {
    const walker: CombinatorWalker<any, null, any, any> = {
        leaf: (_node, _field, _action, value) => value,
        fold: (fields, original) => {
            const rebuilt: Record<string, unknown> = { ...original };
            const grouped = new Map<string, unknown[]>();
            for (const [field, , value] of fields) {
                grouped.getOrInsert(field, []).push(value);
            }
            for (const [field, values] of grouped)
                rebuilt[field] = isArray(
                    (original as unknown as Record<string, unknown>)[field],
                )
                    ? values
                    : values[0];
            return fn(rebuilt as unknown as AnyCombinator);
        },
    };
    return walkCombinator(node, null, walker);
};

/**
 * Apply a list of patch operations to a grammar, in order, producing a new
 * grammar. The input grammar and its entries are never mutated.
 *
 * An operation whose precondition fails (a duplicate definition, a missing
 * rule, a selector that does not pick exactly one alternative) throws a
 * {@link GrammarPatchError} rather than guessing.
 */
export const applyGrammarPatches = <R extends string, M>(
    grammar: Grammar<R, M>,
    ops: readonly PatchOp<string, M>[],
): Grammar<R, M> => {
    let g: Record<string, AnyEntry> = { ...grammar } as Record<
        string,
        AnyEntry
    >;
    for (const p of ops) {
        switch (p.op) {
            case "addRule": {
                if (g[p.name]) throw new RuleExistsError(p.name);
                g[p.name] = p.entry;
                break;
            }
            case "overrideRule": {
                if (!g[p.name]) throw new NoRuleError(p.name);
                g[p.name] = p.entry;
                break;
            }
            case "removeRule": {
                if (!g[p.name]) throw new NoRuleError(p.name);
                const next = { ...g };
                delete next[p.name];
                g = next;
                break;
            }
            case "overrideAttrs": {
                const entry = g[p.name];
                if (!entry) throw new NoRuleError(p.name);
                g[p.name] = { ...entry, ...p.attrs };
                break;
            }
            case "addAlt":
            case "overrideAlt":
            case "removeAlt": {
                const entry = g[p.rule];
                if (!entry) throw new NoRuleError(p.rule);
                const alts = asAlternatives(entry.def);
                if (p.op === "addAlt" && p.target === undefined) {
                    alts.push(p.body);
                } else {
                    const idx = findAlternative(p.rule, alts, p.target!);
                    if (p.op === "removeAlt") {
                        if (alts.length === 1) throw new LastAltError(p.rule);
                        alts.splice(idx, 1);
                    } else if (p.op === "overrideAlt") alts[idx] = p.body;
                    else
                        alts.splice(
                            p.where === "before" ? idx : idx + 1,
                            0,
                            p.body,
                        );
                }
                g[p.rule] = {
                    ...entry,
                    def: fromAlternatives(entry.def, alts),
                } as AnyEntry;
                break;
            }
            case "insertAbove": {
                if (g[p.name]) throw new RuleExistsError(p.name);
                if (!g[p.above]) throw new NoRuleError(p.above);
                const next: Record<string, AnyEntry> = {};
                for (const [name, entry] of Object.entries(g)) {
                    next[name] =
                        name === p.above || name === p.name
                            ? entry
                            : ({
                                  ...entry,
                                  def: mapCombinator(entry.def, (n) =>
                                      n.op === "rule" && n.name === p.above
                                          ? { ...n, name: p.name }
                                          : n,
                                  ),
                              } as AnyEntry);
                }
                next[p.name] = p.entry;
                g = next;
                break;
            }
        }
    }
    return g as Grammar<R, M>;
};
