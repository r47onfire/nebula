# Functions

## grammar

### `renameGrammar`
Rename every rule of a grammar with `rename`, returning a new grammar.
References to the grammar's own rules are renamed to match; references to
rules the grammar does not define are left untouched, so a grammar fragment
designed to be spread into a host grammar (referencing host rules such as
`blank` or `expr`) keeps resolving those against the host. Entry metadata and
parameter names are preserved.
```ts
renameGrammar<R, M>(grammar: Grammar<R, M>, rename: (name: R) => string): Grammar<string, M>
```
**Parameters:**
- `grammar: Grammar<R, M>`
- `rename: (name: R) => string`
**Returns:** `Grammar<string, M>`
