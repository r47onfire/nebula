# Functions

## patch

### `headOf`
The combinator a construct effectively starts with.
```ts
headOf(node: AnyCombinator): AnyCombinator
```
**Parameters:**
- `node: AnyCombinator`
**Returns:** `AnyCombinator`

### `mapCombinator`
Rebuild a combinator tree, applying `fn` to every node, children first.
```ts
mapCombinator(node: AnyCombinator, fn: (node: AnyCombinator) => AnyCombinator): AnyCombinator
```
**Parameters:**
- `node: AnyCombinator`
- `fn: (node: AnyCombinator) => AnyCombinator`
**Returns:** `AnyCombinator`

### `applyGrammarPatches`
Apply a list of patch operations to a grammar, in order, producing a new
grammar. The input grammar and its entries are never mutated.

An operation whose precondition fails (a duplicate definition, a missing
rule, a selector that does not pick exactly one alternative) throws a
GrammarPatchError rather than guessing.
```ts
applyGrammarPatches<R, M>(grammar: Grammar<R, M>, ops: readonly PatchOp<string, M>[]): Grammar<R, M>
```
**Parameters:**
- `grammar: Grammar<R, M>`
- `ops: readonly PatchOp<string, M>[]`
**Returns:** `Grammar<R, M>`
