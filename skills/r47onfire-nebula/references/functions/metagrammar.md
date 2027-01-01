# Functions

## metagrammar

### `metagrammarCSTToCombinator`
Convert a metagrammar CST node (from metagrammar rules, under any
renaming prefix) into the combinator it describes. This is the run handler a
host grammar attaches to the spread metagrammar rules.
```ts
metagrammarCSTToCombinator(node: Node, options?: MetagrammarOptions): AnyCombinator
```
**Parameters:**
- `node: Node`
- `options: MetagrammarOptions` (optional)
**Returns:** `AnyCombinator`

### `parseCombinator`
Parse one combinator from metagrammar syntax and return it: the helper for
defining grammar rules in metagrammar text instead of factory calls, e.g.
`parseCombinator('%keyword="let" &lt;blank&gt; &lt;expr&gt;')`. Throws
MetagrammarError on bad syntax.
```ts
parseCombinator<R, P>(source: string, options?: MetagrammarOptions): GrammarCombinator<R, P>
```
**Parameters:**
- `source: string`
- `options: MetagrammarOptions` (optional)
**Returns:** `GrammarCombinator<R, P>`
