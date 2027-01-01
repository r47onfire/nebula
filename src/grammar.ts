import { id, isArray } from "lib0/function";
import { freeze, keys } from "lib0/object";
import { GrammarCombinator } from "./combinator";
import { param } from "./combinatorFactory";
import { walkCombinator } from "./walk/combinator";

/**
 * One rule of a {@link Grammar}: the rule's definition, plus -- for a
 * parameterized rule -- its parameter names (see {@link ParameterizedRule}). Any
 * further fields are metadata, typed by the grammar's metadata type parameter
 * `M`: Nebula itself never reads them; they are how a consumer keeps per-rule
 * data, such as a compile handler, next to the rule it belongs to.
 */
export type GrammarEntry<R extends string, M = unknown> = (
    NonParameterizedRule<R> | ParameterizedRule<R, any>
) &
    M;

/** A grammar: rule names mapped to their entries. */
export type Grammar<R extends string = string, M = unknown> = Readonly<
    Record<R, GrammarEntry<R, M>>
>;

/**
 * The entries of a grammar definition, checked against the definition's own
 * keys: every entry is a combinator over exactly those rule names.
 */
type GrammarEntries<G, M> = {
    [K in keyof G]: GrammarEntry<keyof G & string, M>;
};

/**
 * Purely for type checking, at runtime this is literally the identity function.
 *
 * Defines a grammar, inferring the rule names from the definition's own keys,
 * so that rule references and parameter references can be checked at the
 * definition site without having to write an explicit `Grammar<...>` annotation
 * with all the rule names.
 *
 * A metadata type for the entries' extra fields can be given explicitly as the
 * first type argument; it defaults to `unknown`, which allows no extra fields.
 */
export const defineGrammar: <
    M = unknown,
    G extends GrammarEntries<G, M> = Record<string, GrammarEntry<string, M>>,
>(
    grammar: G,
) => Grammar<keyof G & string, M> = id;

export type NonParameterizedRule<R extends string, M = unknown> = {
    def: GrammarCombinator<R, never>;
    params?: undefined;
} & M;

/**
 * Inside the body, {@link param} evaluates the combinator that was passed for
 * that parameter at the call site (in the call site's scope).
 */
export type ParameterizedRule<R extends string, P extends string> = {
    def: GrammarCombinator<R, P>;
    params: readonly P[];
};

/**
 * Rename every rule of a grammar with `rename`, returning a new grammar.
 * References to the grammar's own rules are renamed to match; references to
 * rules the grammar does not define are left untouched, so a grammar fragment
 * designed to be spread into a host grammar (referencing host rules such as
 * `blank` or `expr`) keeps resolving those against the host. Entry metadata and
 * parameter names are preserved.
 */
export const renameGrammar = <R extends string, M = unknown>(
    grammar: Grammar<R, M>,
    rename: (name: R) => string,
): Grammar<string, M> => {
    const own = new Set<string>(keys(grammar));
    const renamingTable = new Map<string, string>(
        [...own].map((name) => [name, rename(name as R)]),
    );
    const renameCombinator = (
        node: GrammarCombinator<any, any>,
    ): GrammarCombinator<any, any> =>
        walkCombinator<any, void, any, any>(node, undefined, {
            leaf: (n, field, _action, value) =>
                n.op === "rule" && field === "name" && own.has(value as string)
                    ? renamingTable.get(value as string)!
                    : value,
            fold: (fields, n) => {
                const out: Record<string, unknown> = { ...(n as object) };
                const seen = new Set<string>();
                for (const [field, , value] of fields) {
                    if (isArray((n as any)[field])) {
                        if (!seen.has(field)) {
                            out[field] = [];
                            seen.add(field);
                        }
                        (out[field] as unknown[]).push(value);
                    } else {
                        out[field] = value;
                    }
                }
                return freeze(out) as unknown as GrammarCombinator<any, any>;
            },
        });
    return Object.fromEntries(
        Object.entries(grammar).map(([name, entry]) => [
            renamingTable.get(name)!,
            { ...(entry as object), def: renameCombinator((entry as any).def) },
        ]),
    ) as Grammar<string, M>;
};
