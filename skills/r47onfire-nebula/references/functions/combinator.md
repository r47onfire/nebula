# Functions

## combinator

### `describeCombinator`
Renders a combinator in a compact PEG-like notation, via its operation's
`describe` in opDefs; for debugging grammars.
```ts
describeCombinator(node: GrammarCombinator<any, any>): string
```
**Parameters:**
- `node: GrammarCombinator<any, any>`
**Returns:** `string`
