# Functions

## parseToCST

### `parseToCST`
Parse text into a CST. The CST may contain error nodes if there were syntax
errors.
```ts
parseToCST<R>(text: string, filename: Readonly<URL>, startIndex: number, startRule: R, grammar: Grammar<R>, recoverNodeType: R, errorType: R, memo: Memo<R>, collector?: CompletionCollector, options?: ParseOptions): CSTNode<R>
```
**Parameters:**
- `text: string`
- `filename: Readonly<URL>`
- `startIndex: number`
- `startRule: R`
- `grammar: Grammar<R>`
- `recoverNodeType: R`
- `errorType: R` — default: `...`
- `memo: Memo<R>` — default: `{}`
- `collector: CompletionCollector` (optional)
- `options: ParseOptions` (optional)
**Returns:** `CSTNode<R>`
**Throws:** - PathologicalError If the parse exceeds its work budget (see
  ParseOptions).

### `parsePartial`
Parse truncated text -- everything up to the cursor -- for completions.
Returns the best-effort CST of what was typed (error nodes and all, as
parseToCST produces) plus every Expected recorded along the
way: terminals the remaining input is a prefix of, and named rules that were
expected where the input ran out or whose token matched right up to the end.
Only branches that parsed the input cleanly up to the cursor record anything
-- once error recovery has repaired a construct, its continuations are
guesses and are not reported -- so every suggestion is text the grammar can
actually accept next. Turning those into completion candidates (filtering by
prefix, asking providers for rule contexts) is the host's job.

There is no memo option because results that failed only because the input
ended must never be reused once more text exists. For the same reason, token
rules in a completion-facing grammar should match every prefix of a valid
token, so a half-typed token matches up to the end and its rule is reported,
instead of failing outright and reporting nothing.
```ts
parsePartial<R>(text: string, filename: Readonly<URL>, startRule: R, grammar: Grammar<R>, recoverNodeType: R, errorType: R, options?: ParseOptions): { cst: CSTNode<R>; expected: Expected[] }
```
**Parameters:**
- `text: string`
- `filename: Readonly<URL>`
- `startRule: R`
- `grammar: Grammar<R>`
- `recoverNodeType: R`
- `errorType: R` — default: `...`
- `options: ParseOptions` (optional)
**Returns:** `{ cst: CSTNode<R>; expected: Expected[] }`

### `wouldComplete`
Would inserting `insert` at `from` (replacing the prefix typed so far) match
the grammar? Checked by actually parsing the result with each suffix option;
the insertion counts if some completion of the text parses with the inserted
span consumed and no error node overlapping it.

parsePartial's own suggestions are already filtered to branches that
parsed the input cleanly, so this is mainly for validating host-supplied
candidates (names from a registry, say) before offering them. It costs a few
parses of the text, so apply it to the candidates that survive prefix
filtering, not to a whole registry. `placeholder` must be a token the grammar
accepts where a name-like thing goes.
```ts
wouldComplete<R>(text: string, filename: Readonly<URL>, startRule: R, grammar: Grammar<R>, recoverNodeType: R, from: number, insert: string, suffixes: string[], errorType: R, options?: ParseOptions): boolean
```
**Parameters:**
- `text: string`
- `filename: Readonly<URL>`
- `startRule: R`
- `grammar: Grammar<R>`
- `recoverNodeType: R`
- `from: number`
- `insert: string`
- `suffixes: string[]`
- `errorType: R` — default: `...`
- `options: ParseOptions` (optional)
**Returns:** `boolean`
