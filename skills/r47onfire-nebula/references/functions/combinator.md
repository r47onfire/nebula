# Functions

## combinator

### `describeCombinator`
Renders a combinator in canonical Backolon metagrammar syntax, via its
operation's `describe` in opDefs. The output is unambiguous -- every
flag is shown and children are parenthesized (extraneous parentheses
included) -- so it round-trips: parsing it with the metagrammar
(`grammar.bk`, which implements the same syntax) yields an equivalent
combinator.
```ts
describeCombinator(node: GrammarCombinator<any, any>): string
```
**Parameters:**
- `node: GrammarCombinator<any, any>`
**Returns:** `string`
