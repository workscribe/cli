import { closingQuotePositions } from './shell-syntax'

const QUOTED = String.raw`"[^"]*"|'[^']*'`
// Quotes, brackets and shell separators stay in a word only with more of the word after it, so `"add --pass option"`
// keeps its closing quote and `--password=a&b` or `PASSWORD=ab;cd` lose all of their value. Text that isn't a shell
// command (a note, an agent's message) can hold a secret with a `;` in it, so this is the safe default
const WORD_REST = String.raw`(?:[^\s"');&|]|["');&|](?=[^\s;&|)]))*`
// In a command a short flag's unquoted value ends at `;`, as a shell word does: `mysql -pX;git switch -c y` keeps its
// `git`. Only the patterns that read a command's flags use this
const SHELL_WORD_REST = String.raw`(?:[^\s"');&|]|["')&|](?=[^\s;&|)]))*`
// A flag's value. A leading `-` is the next flag, not a value (`mongosh -p --tls`).
const VALUE = String.raw`(?:${QUOTED}|[^\s"'\-]${WORD_REST})`
const SHELL_VALUE = String.raw`(?:${QUOTED}|[^\s"'\-]${SHELL_WORD_REST})`
const VALUE_OR_DASHED = String.raw`(?:${QUOTED}|[^\s"']${WORD_REST})`
// The limits keep a very long line fast, as these patterns run inside lookbehinds. A quoted string counts as one part
const MAX_COMMAND_PARTS = 1000
const MAX_QUOTED_LENGTH = 64_000
const MAX_PARTS_BEFORE_LOGIN = 200
const MAX_PARTS_AFTER_LOGIN = 300
// One simple command's next parts: a separator in quotes doesn't end it, and neither does a line continuation. Quotes
// that don't pair, as in `-u o\'brien`, are read as plain characters instead, so they can't hide the flag after them
function sameCommand(maxParts: number): string {
  const quoted = String.raw`"[^"]{0,${MAX_QUOTED_LENGTH}}"|'[^']{0,${MAX_QUOTED_LENGTH}}'`
  return String.raw`(?:(?:${quoted}|\\\n|[^|;&\n"']){0,${maxParts}}?|[^|;&\n]{0,${maxParts}}?)`
}
const SAME_COMMAND = sameCommand(MAX_COMMAND_PARTS)
// Tools are found by leaving out what can't be one, not by listing where one can be: a form nobody listed (`timeout 30
// mysql -pX`) must cost a lost word at worst, never a stored password. So not `a.zip` or `mongo:7`, the container in
// `--name mongo`, the host in `ssh mongo -p 22`, or a word in a message: `git commit -m "fix mongo -p flag"`
const NOT_PART_OF_A_WORD = String.raw`(?<![\w.:@-])`
const NOT_A_NAME = String.raw`(?<!--name(?:\s+|=)|\bssh\s+)`
const NOT_IN_A_MESSAGE = String.raw`(?<!\s(?:-[as]*m|--message|--title|--body|--subject)[\s=]*["'][^"'\n]{0,${MAX_COMMAND_PARTS}})`
// A lookbehind runs right to left, so the slow check goes first here and runs last
const TOOL_WORD_START = `${NOT_IN_A_MESSAGE}${NOT_A_NAME}${NOT_PART_OF_A_WORD}`
// A version after the name is still the tool: `mysql@8`, Homebrew's name for it
const TOOL_WORD_END = String.raw`(?:@\d[\w.]*)?(?:\.exe)?["'\x60)]?(?=\s)`
// `-p 27017:27017` publishes a port. A bare number stays a possible password: `mongosh -p 12345`
const NOT_A_PORT_MAPPING = String.raw`(?!(?:[\d.]+:)?\d+:\d+(?:\/\w+)?(?=\s|$))`

const LONG_SECRET_FLAGS = [
  'password',
  '(?!no-)[\\w-]*-password',
  'passwd',
  'passphrase',
  'pass',
  'pwd',
  'secret(?:-key)?',
  'client[-_]secret',
  'token',
  'access-token',
  'refresh-token',
  'auth[-_]?token',
  'private-key',
  'api[-_]?key',
  // aws's: `iam create-access-key --secret-access-key`, `sts … --session-token`, `secretsmanager … --secret-string`
  'secret-access-key',
  'session-token',
  'security-token',
  'secret-string',
].join('|')
// After a long flag, `=` always introduces a value, and a space does unless the next flag follows
const LONG_FLAG_VALUE_START = String.raw`(?:=|\s+(?!--))`
// `sort --key=2,3` and `--key certs/server.key` name a field and a file, not a secret
const MAX_SORT_FIELD_DIGITS = 2
const SORT_FIELD = String.raw`\d{1,${MAX_SORT_FIELD_DIGITS}}`
// A path may be a Windows one: `C:\Users\dev\.ssh\id_rsa`
const PATH_CHARACTERS = String.raw`[\w./~:\\-]*`
const NOT_A_KEY = String.raw`(?:${SORT_FIELD}(?:[.,]${SORT_FIELD})*|${PATH_CHARACTERS}\.(?:key|pem|crt|p12|pfx|der)|${PATH_CHARACTERS}[\\/]id_\w+)(?=\s|$)`
// A branch, not a key: lowercase words, none of them long. A real key has a long run or mixed case
const MAX_SLUG_WORD_LENGTH = 15
const MAX_SLUG_WORDS_AFTER_FIRST = 8
const SLUG_WORD = `[a-z0-9]{1,${MAX_SLUG_WORD_LENGTH}}`
const UUID_IN_A_KEY = String.raw`[a-z-]{0,20}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`
const SLUG_AFTER_SK = String.raw`(?!${UUID_IN_A_KEY})${SLUG_WORD}(?:-${SLUG_WORD}){0,${MAX_SLUG_WORDS_AFTER_FIRST}}(?![\w-])`
const LOGIN_TOOLS = 'docker|podman|podman-remote|nerdctl|helm|az'
const EVERYDAY_HEADERS = 'api-key|cookie|set-cookie'
// A hyphenated name that ends in a credential word: `X-Vault-Token`, `X-Amz-Security-Token`, `Api-Token`, `X-Auth-Key`,
// and the older `x-api-key` and `private-token`. Not everyday words, unlike `cookie`, so they count anywhere:
// `http x.io X-Api-Key:SECRET`, `HDR="X-Api-Key: SECRET"`. `Idempotency-Key` and `X-Request-Id` stay. The bounds keep a
// very long run of dashed words fast
export const MAX_HEADER_NAME_WORD_LENGTH = 24
const MAX_HEADER_NAME_WORDS = 6
const HEADER_CREDENTIAL_WORDS = 'token|secret|password|passwd|credentials?|api-?key|auth-?key|access-?key'
const CREDENTIAL_HEADERS = String.raw`(?:[a-z0-9]{1,${MAX_HEADER_NAME_WORD_LENGTH}}-){1,${MAX_HEADER_NAME_WORDS}}(?:${HEADER_CREDENTIAL_WORDS})`
const HEADER_FLAG = String.raw`(?<![\w-])(?:-\w*H|--(?:proxy-)?header)[\s=]*`

// A key that is a secret word on its own, in `terraform -var 'token=…'`, `helm --set secret=…`, `ansible -e token=…`.
// Not `key`, which is too common a name for a field (`sort --key`, `label key=value`)
const SECRET_KEY_NAMES = String.raw`password|passwd|pwd|pass|token|secret|credentials?|api[-_]?key|access[-_]?key|secret[-_]?key|private[-_]?key`
// `token=true` and `secret=false` are switches
const NOT_A_SWITCH = String.raw`(?!(?:true|false)(?![\w-]))`
// `vault login <token>` and `vault operator unseal <key>`: the first word that isn't a flag or a `name=value` pair
const MAX_VAULT_FLAGS = 6
const VAULT_FLAGS = String.raw`(?:\s+-[\w-]+(?:=[^\s"']*)?){0,${MAX_VAULT_FLAGS}}`
const VAULT_ARGUMENT = String.raw`(?:${QUOTED}|[^\s"'=-][^\s"'=]*(?=\s|$))`
// The key of one `name=value` pair of `vault kv put`; a flag such as `-mount=secret` is not one
const MAX_VAULT_KEY_LENGTH = 64
const VAULT_PAIR_KEY = String.raw`[A-Za-z_][\w.-]{0,${MAX_VAULT_KEY_LENGTH - 1}}`
// A secret a command writes as plain text (WOR-204): `echo "password: …" > values.yaml`. Only a writer is read, so a
// commit message or a note that says "password: required" is left alone
const WRITER_VERBS = String.raw`echo|printf|tee|sed|awk|gawk`
// A one-line script is read for `key: value` in the text it writes, never for `key = value`, which is code:
// `node -e "const token = getToken()"`
const SCRIPT_VERBS = String.raw`perl|python3?|node|ruby`
// The limits below keep a very long line fast: these patterns run inside lookbehinds, where an unbounded run backtracks
// A key's prefix, `client_` or `db.` in `client_secret` and `db.password`
const MAX_WRITTEN_KEY_PREFIX_LENGTH = 32
// The spaces around the `:` or `=` of a key
const MAX_WRITTEN_KEY_SPACES = 4
// Short values are words (`no`, `see`, `x`), not secrets
const MIN_WRITTEN_VALUE_LENGTH = 6
// How far into a `printf` format string a key is looked for, and how many arguments are read after it
const MAX_PRINTF_FORMAT_LENGTH = 200
const MAX_PRINTF_ARGUMENTS = 10
// A key that ends in a secret word, after an optional prefix that ends in `_`, `-` or `.`: `client_secret`, `db.password`,
// not `bypass` or `tokenizer`. It starts a word, or follows a `\n` or `\t` written out in a string
const WRITTEN_KEY_NAME = String.raw`(?:(?<![\w.-])|(?<=\\[nt]))(?:[\w.-]{0,${MAX_WRITTEN_KEY_PREFIX_LENGTH}}[_.-])?(?:${anyCase(SECRET_KEY_NAMES)})`
const WRITTEN_COLON_KEY = String.raw`${WRITTEN_KEY_NAME}\s{0,${MAX_WRITTEN_KEY_SPACES}}:\s{0,${MAX_WRITTEN_KEY_SPACES}}`
// INI style, `token = value`, with a space each side. Prose says `set password = prompt`, so its value must have a digit
// or a capital, as a generated secret does
const WRITTEN_SPACED_EQUALS_KEY = String.raw`${WRITTEN_KEY_NAME}\s{1,${MAX_WRITTEN_KEY_SPACES}}=\s{1,${MAX_WRITTEN_KEY_SPACES}}`
// In a `printf` format the key is followed by `%s`, so either sign counts and the value is a later argument
const PRINTF_FORMAT_KEY = String.raw`${WRITTEN_KEY_NAME}\s{0,${MAX_WRITTEN_KEY_SPACES}}[:=]\s{0,${MAX_WRITTEN_KEY_SPACES}}`
// What a value cannot start with: a variable (`$X`), a placeholder (`<…>`, `{{…}}`, `%s`), a regex (`.*`, `^`, `\`) or
// what is already redacted (`[REDACTED]`); and the words that are switches, not secrets
const NOT_A_WRITTEN_VALUE = String.raw`(?![$<{%.*\\^\[]|(?:true|false|null|none|yes|no)(?![\w-]))`
// What a value is made of: not a space, a quote, a backslash or a shell separator. A `/` inside it is part of it
// (base64); a `/` that ends it is a `sed` delimiter and stays
const WRITTEN_VALUE_CHARACTERS = String.raw`(?:[^\s"'\\;&|)/]|/(?=[^\s"'\\;&|)/]))`
const WRITTEN_VALUE = String.raw`${NOT_A_WRITTEN_VALUE}${WRITTEN_VALUE_CHARACTERS}{${MIN_WRITTEN_VALUE_LENGTH},}`
// A `printf` argument is often quoted, `printf 'password: %s\n' "SECRET"`: a quoted literal, not `"$NAME"`
const QUOTED_WRITTEN_VALUE = String.raw`(?:"${NOT_A_WRITTEN_VALUE}[^"\n]{${MIN_WRITTEN_VALUE_LENGTH},}"|'${NOT_A_WRITTEN_VALUE}[^'\n]{${MIN_WRITTEN_VALUE_LENGTH},}')`
const REQUIRES_DIGIT_OR_CAPITAL = String.raw`(?=[^\s"'\\;&|)]*[A-Z0-9])`
// The verbs that print their first argument, with their flags, and the `tee` that writes it to a file:
// `echo -n SECRET | tee -a ~/.vault-pass`
const ECHO_VERBS = String.raw`echo|printf`
const ECHO_FLAGS = String.raw`(?:\s+-[neE]+)*`
const TEE_TARGET = String.raw`\|\s*tee(?:\s+-a)?\s+`
// The extension of a file name: `.txt`, `.json`
const MAX_FILE_EXTENSION_LENGTH = 5
// The file a bare secret is written to is named for it: its last word is a secret word, `.vault-pass`, `my_token.txt`,
// `credentials.json`, but not `passenger.log`, `token_count.txt` or `.secretive`. Not `key`: `authorized_keys` is public
const SECRET_FILE_WORDS = String.raw`password|passwd|pass|secret|token|credential`
const SECRET_FILE_TARGET = String.raw`[^\s"'|;&]*?(?<![A-Za-z0-9])(?:${SECRET_FILE_WORDS})s?(?:\.[A-Za-z0-9]{1,${MAX_FILE_EXTENSION_LENGTH}})?(?=[\s"'|;&)]|$)`
// A Kubernetes key is at most 253 characters
const MAX_LITERAL_NAME_LENGTH = 253
// `ansible-vault encrypt_string --name x 'one' 'two'`: each plaintext, past the flags that take a value
const MAX_ENCRYPT_STRING_VALUES = 20
const ANSIBLE_VAULT_VALUE_FLAGS = String.raw`(?:-n|--name|--vault-id|--encrypt-vault-id|--vault-password-file|--vault-pass-file|--stdin-name|--output)`

/**
 * The pattern with each letter outside a `[…]` class matching either case: `pass` as `[pP][aA][sS][sS]`. For the key of a
 * written secret (`Password:`, `TOKEN:`) without the `i` flag, which would also let a lowercase letter pass for the capital
 * that `REQUIRES_DIGIT_OR_CAPITAL` asks of a value.
 */
function anyCase(pattern: string): string {
  let insideClass = false
  return [...pattern]
    .map((character) => {
      if (character === '[') insideClass = true
      if (character === ']') insideClass = false
      const isLetter = /[A-Za-z]/.test(character)
      return isLetter && !insideClass ? `[${character.toLowerCase()}${character.toUpperCase()}]` : character
    })
    .join('')
}

/** Matches the value that follows `prefix`, leaving the prefix in place. */
function valueAfter(prefix: string, value = VALUE): RegExp {
  return new RegExp(`(?<=${prefix})${value}`, 'g')
}

/** Matches a short flag's value, when the tool is a word of the same command. */
function toolFlagValue(tools: string, flag: string): RegExp {
  return valueAfter(String.raw`${TOOL_WORD_START}(?:${tools})${TOOL_WORD_END}${SAME_COMMAND}\s${flag}`, SHELL_VALUE)
}

/** Matches what follows `name` in `"name:value"` and `'name:value'`. Each stops where its quoting does. */
function quotedValuesAfterName(prefix: string, name: string, flags = 'g'): RegExp[] {
  return [
    new RegExp(String.raw`(?<=${prefix}"${name})[^"\s][^"\n]*`, flags),
    new RegExp(String.raw`(?<=${prefix}'${name})[^'\s][^'\n]*`, flags),
  ]
}

/** Matches what follows `name` in `name:value`, in each way a shell can quote it. */
function valuesAfterName(prefix: string, name: string, flags = 'g'): RegExp[] {
  return [
    ...quotedValuesAfterName(prefix, name, flags),
    new RegExp(String.raw`(?<=${prefix}${name})(?:${QUOTED})`, flags),
    new RegExp(String.raw`(?<=${prefix}${name})[^\s"'|;&]+`, flags),
  ]
}

const SENSITIVE_VARIABLE_WORDS = 'TOKEN|SECRET|KEY|PASSWORD|PASS|AUTH|CREDENTIAL|_PWD'
const QUERY_SECRET_NAME = String.raw`key|[\w-]*(?:token|secret|password|passwd|pwd|api[-_]?key)`
const JSON_SECRET_NAME = String.raw`[\w-]*(?:token|secret|password|passwd|pwd|api[-_]?key)`

// A value assigned in code: `const API_KEY = '…'`, `token: "…"`, `Client(secret='…')`. The name must end with a secret
// word, so `tokenizer` and `authorName` stay. The value is a quoted string of some length that isn't a placeholder, so
// `token = ''` and `auth: 'basic'` stay too. Prose with the same shape in a commit message or note is redacted as well:
// that is the price of catching `node -e "token = '…'"`
const CODE_SECRET_WORDS = String.raw`api[-_]?key|access[-_]?key|secret[-_]?key|private[-_]?key|token|secret|password|passwd|pwd|credentials?|auth(?:orization)?`
const MAX_CODE_NAME_LENGTH = 64
const MAX_OPERATOR_PADDING = 4
const MIN_CODE_VALUE_LENGTH = 8

/**
 * One way of quoting the value of a secret-named assignment. `open` is the opening quote (a group of its own) and
 * `secret` the value, which ends where `close` begins. The match includes the opening quote so `redactBuiltin` can tell
 * it opens a string: in `grep "api_key = " src "x y z w"` the quote after `= ` closes one.
 */
function codeAssignment({ open, valueCharacter, close }: CodeQuoteForm): RegExp {
  const name = String.raw`(?<![\w.-])[\w.-]{0,${MAX_CODE_NAME_LENGTH}}?(?:${CODE_SECRET_WORDS})(?:\\?["'])?`
  const operator = String.raw`\s{0,${MAX_OPERATOR_PADDING}}[:=](?!=)\s{0,${MAX_OPERATOR_PADDING}}`
  const value = String.raw`(?![$<{%])(?:${valueCharacter}){${MIN_CODE_VALUE_LENGTH},}`
  return new RegExp(String.raw`${name}${operator}(?<open>${open})(?<secret>${value})(?=${close})`, 'gi')
}

interface CodeQuoteForm {
  open: string
  valueCharacter: string
  close: string
}

// A quote's SQL escape is the quote doubled: `'it''s a key'`
const SQL_DOUBLED_SINGLE_QUOTE = "|''"

/** `'value'` or `"value"`, where a backslash escapes any character, a quote included: `'it\'s a key'`. */
function plainForm(quote: string): CodeQuoteForm {
  return {
    open: String.raw`(?<!\\)${quote}`,
    valueCharacter: String.raw`[^\\\n${quote}]|\\[^\n]${quote === "'" ? SQL_DOUBLED_SINGLE_QUOTE : ''}`,
    close: quote,
  }
}

/** `\"value\"`, a value whose quotes a shell escaped: the value ends at the next `\"`. */
function shellEscapedForm(quote: string): CodeQuoteForm {
  return {
    open: String.raw`\\${quote}`,
    valueCharacter: String.raw`[^\\\n${quote}]|\\(?!${quote})`,
    close: String.raw`\\${quote}`,
  }
}

const CODE_QUOTES = ['"', "'"]
const CODE_QUOTE_FORMS = [plainForm, shellEscapedForm]

function codeAssignments(): RegExp[] {
  return CODE_QUOTES.flatMap((quote) => CODE_QUOTE_FORMS.map((form) => codeAssignment(form(quote))))
}

// The credential forms of infrastructure tooling: vault, aws, az, gcloud, terraform and tofu, kubectl, helm, ansible and
// the container tools. A secret-named key is read wherever it sits (`terraform apply -var 'token=…'`, `helm --set
// secret=…`, `ansible -e token=…`, `-var=token=…`); the rest are the places a tool takes a value with no secret word
// next to it, so each is named with its tool
function infrastructurePatterns(): RegExp[] {
  const vaultCommand = String.raw`${TOOL_WORD_START}vault${TOOL_WORD_END}`
  return [
    // Like `password=` below, this also redacts the same shape in a commit message or a note
    new RegExp(String.raw`(?<=(?:^|[\s"'.,{(=&;])(?:${SECRET_KEY_NAMES})=)${NOT_A_SWITCH}[^\s"';&]+`, 'gi'),
    // terraform's and tofu's `login -token <value>`
    toolFlagValue('terraform|tofu', String.raw`-token[\s=]+`),
    // The password half of `podman pull --creds user:password`, also skopeo's `--src-creds` and `--dest-creds`
    ...valuesAfterName(String.raw`(?<![\w-])--(?:src-|dest-)?creds?[\s=]+`, String.raw`[^:\s"']*:`),
    // `curl -u TOKEN:`, quoted or not: with no password, the secret is the user name
    valueAfter(
      String.raw`\bcurl\b["']?${SAME_COMMAND}\s(?:-\w*u[\s=]*|--user[\s=]+)["']?`,
      String.raw`[^:\s"']+(?=:(?=[\s"']|$))`
    ),
    // vault: the token of `vault login <token>`, the key of `vault operator unseal <key>`, and every value of
    // `vault kv put|patch path name=value`, whatever the name
    valueAfter(
      String.raw`${vaultCommand}[^|;&\n]{0,${MAX_PARTS_BEFORE_LOGIN}}?\slogin${TOOL_WORD_END}${VAULT_FLAGS}\s+`,
      VAULT_ARGUMENT
    ),
    valueAfter(
      String.raw`${vaultCommand}[^|;&\n]{0,${MAX_PARTS_BEFORE_LOGIN}}?\soperator\s+unseal${TOOL_WORD_END}${VAULT_FLAGS}\s+`,
      VAULT_ARGUMENT
    ),
    valueAfter(
      String.raw`${vaultCommand}${SAME_COMMAND}\skv\s+(?:put|patch)${TOOL_WORD_END}${SAME_COMMAND}\s${VAULT_PAIR_KEY}=`,
      VALUE_OR_DASHED
    ),
    // aws: `ssm put-parameter --value`, whatever `--type` says: a plain String parameter can't be told from a
    // SecureString when the flags come in either order
    valueAfter(
      String.raw`${TOOL_WORD_START}aws${TOOL_WORD_END}${SAME_COMMAND}\sssm\s+put-parameter${TOOL_WORD_END}${SAME_COMMAND}\s--value[\s=]+`,
      SHELL_VALUE
    ),
    // az: a Key Vault secret's `--value` (`az login -p` is read with the other login commands)
    valueAfter(
      String.raw`${TOOL_WORD_START}az${TOOL_WORD_END}${SAME_COMMAND}\skeyvault\s+secret\s+set${TOOL_WORD_END}${SAME_COMMAND}\s--value[\s=]+`,
      SHELL_VALUE
    ),
    // ansible-vault encrypt_string takes the plaintext on the command line: each one that follows only other
    // plaintexts and the flags that take a value, such as `--name x`
    valueAfter(
      String.raw`${TOOL_WORD_START}ansible-vault${TOOL_WORD_END}${SAME_COMMAND}\sencrypt_string` +
        String.raw`(?:\s+(?:${ANSIBLE_VAULT_VALUE_FLAGS}(?:=|\s+)(?:${QUOTED}|[^\s"']+)|${QUOTED}|[^\s"'-][^\s"']*)){0,${MAX_ENCRYPT_STRING_VALUES}}?\s+`,
      VALUE
    ),
  ]
}

// What a command writes as plain text: `echo "password: …" > values.yaml`, `printf`, `tee`, a here-string, `sed -i`, a
// one-line script, and a bare secret echoed into a file named for it. A heredoc body is never stored, so it needs no rule
function writtenTextPatterns(): RegExp[] {
  const afterVerbs = (verbs: string) => String.raw`${TOOL_WORD_START}(?:${verbs})${TOOL_WORD_END}${SAME_COMMAND}`
  // `key: value`, and `key = value` (INI) when its value looks generated, wherever `prefix` says text is written
  const keyedValues = (prefix: string): RegExp[] => [
    valueAfter(`${prefix}${WRITTEN_COLON_KEY}`, WRITTEN_VALUE),
    valueAfter(`${prefix}${WRITTEN_SPACED_EQUALS_KEY}`, `${REQUIRES_DIGIT_OR_CAPITAL}${WRITTEN_VALUE}`),
  ]
  const printfFormat = String.raw`(?:'[^']{0,${MAX_PRINTF_FORMAT_LENGTH}}?${PRINTF_FORMAT_KEY}%s[^']*'|"[^"]{0,${MAX_PRINTF_FORMAT_LENGTH}}?${PRINTF_FORMAT_KEY}%s[^"]*")`
  const printfArgument = String.raw`(?:"[^"]*"|'[^']*'|[^\s"'<>|;&]+)`
  return [
    ...keyedValues(afterVerbs(WRITER_VERBS)),
    // A one-line script is read for `key: value` only: `key = value` is code
    valueAfter(`${afterVerbs(SCRIPT_VERBS)}${WRITTEN_COLON_KEY}`, WRITTEN_VALUE),
    // The same in a here-string: `cat > f.yaml <<< "password: …"`
    ...keyedValues(String.raw`<<<\s*["']?`),
    // `printf 'password: %s\n' SECRET`: the arguments after a format that has a secret-named key
    valueAfter(
      String.raw`${TOOL_WORD_START}printf${TOOL_WORD_END}\s+${printfFormat}(?:\s+${printfArgument}){0,${MAX_PRINTF_ARGUMENTS}}?\s+`,
      `(?:${WRITTEN_VALUE}|${QUOTED_WRITTEN_VALUE})`
    ),
    // A bare secret written to a file named for it: `echo -n SECRET > .secret`, `echo SECRET | tee ~/.vault-pass`
    new RegExp(
      String.raw`(?<=${TOOL_WORD_START}(?:${ECHO_VERBS})${TOOL_WORD_END}${ECHO_FLAGS}\s+["']?)${WRITTEN_VALUE}` +
        String.raw`(?=["']?\s*(?:>{1,2}\s*|${TEE_TARGET})["']?${SECRET_FILE_TARGET})`,
      'g'
    ),
  ]
}

// Patterns that match known sensitive values
const PATTERNS_WITHOUT_GUARD: RegExp[] = [
  // AWS access keys
  /AKIA[0-9A-Z]{16}/g,
  // AWS secret access keys (40 char base64-ish after common env vars), and the session and security tokens, as
  // `aws configure set aws_session_token <value>` has them
  new RegExp(String.raw`(?<=AWS_(?:SECRET_ACCESS_KEY|SESSION_TOKEN|SECURITY_TOKEN)[=\s]+)${VALUE_OR_DASHED}`, 'gi'),
  // GitHub tokens
  /\bgh[pousr]_[a-zA-Z0-9]{36}/g,
  /github_pat_[a-zA-Z0-9_]{82}/g,
  // AI provider, Google and npm keys
  new RegExp(String.raw`\bsk-(?!${SLUG_AFTER_SK})[\w-]{20,}`, 'g'),
  /\bAIza[a-zA-Z0-9_-]{30,}/g,
  /\bnpm_[a-zA-Z0-9]{30,}/g,
  // GitLab tokens
  /glpat-[a-zA-Z0-9\-]{20}/g,
  // Generic JWTs (three base64url segments)
  /eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g,
  // Slack tokens and incoming webhook URLs
  /xox[baprs]-[a-zA-Z0-9\-]+/g,
  /https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[a-zA-Z0-9]+/g,
  // Stripe keys
  /sk_(live|test)_[a-zA-Z0-9]{24,}/g,
  // Values after long-form secret flags, `--flag value` or `--flag=value`. `--password-stdin` isn't one: no match on its
  // `-stdin`. A bare short flag means nothing without knowing the tool: see below
  new RegExp(String.raw`(?<=(?<![\w-])--(?:${LONG_SECRET_FLAGS})${LONG_FLAG_VALUE_START})${VALUE_OR_DASHED}`, 'gi'),
  new RegExp(String.raw`(?<=(?<![\w-])--key${LONG_FLAG_VALUE_START})(?!${NOT_A_KEY})${VALUE_OR_DASHED}`, 'gi'),
  // A password attached to the flag: `mysql -pSECRET`. `mysql -p db` prompts, so there's no value to remove, and
  // `psql -p 5432` is a port, so psql isn't listed
  toolFlagValue(
    'mysql|mysqldump|mysqladmin|mysqlimport|mysqlshow|mysqlcheck|mycli|mysqlsh|mariadb|mariadb-dump|mariadb-admin|' +
      'mariadb-import|mariadb-show|mariadb-check',
    '-p'
  ),
  // Short flags that take a secret, for the tools where they do
  toolFlagValue('sshpass', String.raw`-p\s*`),
  toolFlagValue('mongosh|mongo|mongodump|mongorestore|mongoexport|mongoimport', String.raw`-p\s*${NOT_A_PORT_MAPPING}`),
  toolFlagValue('redis-cli', String.raw`-a\s*`),
  toolFlagValue('ssh-keygen', String.raw`-[NP]\s*`),
  toolFlagValue('zip|unzip', String.raw`-P\s*`),
  // 7-Zip's password is attached to the flag, like mysql's: `7z a -pSECRET out.7z dir`
  toolFlagValue('7z|7za|7zr', '-p'),
  toolFlagValue('openssl', String.raw`-k\s+`),
  valueAfter(
    String.raw`${TOOL_WORD_START}(?:${LOGIN_TOOLS})${TOOL_WORD_END}[^|;&\n]{0,${MAX_PARTS_BEFORE_LOGIN}}?\slogin` +
      String.raw`${TOOL_WORD_END}${sameCommand(MAX_PARTS_AFTER_LOGIN)}\s-p\s*${NOT_A_PORT_MAPPING}`,
    SHELL_VALUE
  ),
  // openssl's `-pass pass:SECRET`, also -passin and -passout, with or without quotes around it
  /(?<=\s-pass(?:in|out|word)?\s+pass:)\S+/g,
  /(?<=\s-pass(?:in|out|word)?\s+["']pass:)[^"'\s]+/g,
  // curl's cookies, which also covers a cookie file's name: `curl -b s=SECRET`
  valueAfter(String.raw`\bcurl\b["']?${SAME_COMMAND}\s(?:--cookie|-\w*b)[\s=]+`),
  // The password half of `curl -u user:password`
  ...valuesAfterName(String.raw`\bcurl\b["']?${SAME_COMMAND}\s(?:-\w*u[\s=]*|--user[\s=]+)`, String.raw`[^:\s"']*:`),
  // The password half of httpie's `http -a user:password`
  ...valuesAfterName(
    String.raw`${TOOL_WORD_START}(?:http|https|xh|xhs)${TOOL_WORD_END}${SAME_COMMAND}\s(?:-a[\s=]*|--auth[\s=]+)`,
    String.raw`[^:\s"']*:`
  ),
  // A secret's value given as a flag: `gh secret set NAME --body SECRET`, or `kubectl create secret generic s
  // --from-literal=token=SECRET`
  valueAfter(String.raw`\bgh\s+secret\s+set\b${SAME_COMMAND}\s(?:--body|-b)[\s=]+`, SHELL_VALUE),
  // Every value of a Secret is a secret, whatever its key is called, with `=` or a space after the flag
  new RegExp(String.raw`(?<=--from-literal[=\s]+["']?[\w.-]{1,${MAX_LITERAL_NAME_LENGTH}}=)${VALUE_OR_DASHED}`, 'g'),
  // Tokens handed over on stdin: `echo SECRET | docker login --password-stdin`, `gh auth login --with-token <<< SECRET`
  new RegExp(
    String.raw`(?<=\b(?:echo(?:\s+-[neE]+)*|printf(?:\s+["']?%s(?:\\n)?["']?)?)\s+)${VALUE}` +
      String.raw`(?=\s*\|[^;&\n]{0,${MAX_COMMAND_PARTS}}?(?:--(?:password-stdin|with-token)|\bgcloud\s+secrets\s+(?:create|versions\s+add)\b))`,
    'g'
  ),
  valueAfter(String.raw`--(?:password-stdin|with-token)\s*<<<\s*`),
  ...infrastructurePatterns(),
  ...writtenTextPatterns(),
  // Headers. A scheme or a header flag is required for Authorization, so prose like "Authorization: added middleware"
  // stays. An everyday word needs to look like a header, so `git commit -m "cookie: rotate on login"` stays: a header
  // flag, `Cookie:value` with no space, or a quoted `"Cookie: value"` outside a message
  /(?<=\bauthorization:\s*(?:bearer|basic|token)\s+)[^\s"']+/gi,
  /(?<=\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{8,}/gi,
  ...valuesAfterName(HEADER_FLAG, String.raw`(?:${EVERYDAY_HEADERS}):\s*`, 'gi'),
  ...valuesAfterName(HEADER_FLAG, String.raw`authorization:\s*(?!(?:bearer|basic|token)\s)`, 'gi'),
  ...quotedValuesAfterName('', String.raw`${NOT_IN_A_MESSAGE}(?:${EVERYDAY_HEADERS}):\s*`, 'gi'),
  ...valuesAfterName('', String.raw`(?<![\w-])(?:${EVERYDAY_HEADERS}):`, 'gi'),
  ...valuesAfterName('', String.raw`\b(?:${CREDENTIAL_HEADERS}):\s*`, 'gi'),
  // Private keys, whole blocks, as heredocs and `echo` can carry them
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  // password=... inside a string or query: `psql "host=x password=SECRET"`, `--set db.password=SECRET`
  /(?<=(?:^|[\s"'?&=.])(?:password|passwd|pwd)=)[^\s"';&]+/gi,
  // A secret in a query string or in JSON: `curl "x.io?token=SECRET"`, `curl -d '{"password":"SECRET"}'`
  new RegExp(String.raw`(?<=[?&](?:${QUERY_SECRET_NAME})=)[^\s"'&#]+`, 'gi'),
  new RegExp(String.raw`(?<=["'](?:${JSON_SECRET_NAME})\\?["']\s*:\s*\\?")[^"\\\n]+`, 'gi'),
  // npm's auth settings, with or without `=`: `npm config set //registry/:_password SECRET`
  /(?<=:_(?:password|auth|authToken)[=\s]+)\S+/g,
  // export VAR=VALUE where VAR looks sensitive
  new RegExp(String.raw`(?<=export\s+(?:[A-Z_]*(?:${SENSITIVE_VARIABLE_WORDS})[A-Z_]*)=)${VALUE_OR_DASHED}`, 'gi'),
  // Inline assignment: VAR_WITH_SENSITIVE_KEYWORD=value cmd  (e.g. API_KEY=secret npm start)
  // Lookbehind matches only the variable-name= prefix, so only the value is replaced
  new RegExp(String.raw`(?<=[A-Z_][A-Z0-9_]*(?:${SENSITIVE_VARIABLE_WORDS})[A-Z0-9_]*=)${VALUE_OR_DASHED}`, 'gi'),
  // The same with nothing before the keyword: `TOKEN=SECRET npm start`. Capitals only, so `--author=me` and `key=value` stay
  new RegExp(
    String.raw`(?<=(?:^|[\s;&|(])(?:TOKEN|SECRET|KEY|PASSWORD|PASS|AUTH|CREDENTIALS?)=)${VALUE_OR_DASHED}`,
    'g'
  ),
  // Credentials embedded in connection string URLs (e.g. DATABASE_URL=postgres://user:pass@host/db)
  // Matches the password segment between :// user : password @ — preserves scheme and host
  /(?<=[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:@\s/]*:)[^@\s]+(?=@)/g,
  // A token as the whole userinfo of an https URL: `git clone https://TOKEN@github.com/org/repo`
  /(?<=https?:\/\/)[^\s:@/?#]+(?=@)/g,
  // Linear API keys and OAuth tokens, wherever they appear: `echo lin_api_…`
  /(?<![A-Za-z0-9])lin_(?:api|oauth)_[A-Za-z0-9]{20,}/g,
  // A value assigned in code, last so the patterns above get the first look: `node -e "const API_KEY = '…'"`
  ...codeAssignments(),
]

/**
 * Lets a pattern skip whitespace without looking behind it (WOR-205). A pattern is `(?<=prefix)value`, and the engine
 * tries the prefix at every position first: inside a run of whitespace each position read back over the whole run
 * (`\s+`, `[\s=]*`), so a run of n took n² steps. No value starts with whitespace, so a lookahead that needs a
 * non-space character first costs one step per position and the prefix is read only where a value could start.
 */
function skippingWhitespace(pattern: RegExp): RegExp {
  return new RegExp(String.raw`(?=\S)${pattern.source}`, pattern.flags)
}

const BUILTIN_PATTERNS = PATTERNS_WITHOUT_GUARD.map(skippingWhitespace)

export const REDACTED_TEXT = '[REDACTED]'

/**
 * Where the redacted text starts: the whole match, or only its `secret` group, which follows its `open` quote. Null
 * when that quote ends a string rather than opening one, so what follows it isn't a value.
 */
function redactionStart(found: RegExpExecArray, isClosingQuote: (index: number) => boolean): number | null {
  const [match] = found
  const secret = found.groups?.secret
  if (secret !== undefined) {
    const start = found.index + match.length - secret.length
    return isClosingQuote(start - 1) ? null : start
  }
  const startsWithQuote = match.startsWith('"') || match.startsWith("'")
  return startsWithQuote && isClosingQuote(found.index) ? null : found.index
}

/**
 * Replaces what `pattern` matches, except a value whose quote ends a string. A value in quotes starts at the quote that
 * opens it: in `echo "use mongo -p" && git switch -c x && echo "y"`, the quote right after `-p` ends the first string,
 * and what it would take as the value is the command between the strings. A match with a `secret` group keeps
 * everything before it, quote included.
 */
function redactBuiltin(text: string, pattern: RegExp): string {
  let result = ''
  let copiedUpTo = 0
  let closingQuotes: Set<number> | undefined
  // Found on the first quoted match only, so a line without one costs nothing
  const closingQuoteIndexes = () => (closingQuotes ??= closingQuotePositions(text))
  pattern.lastIndex = 0
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    const [match] = found
    const start = redactionStart(found, (index) => closingQuoteIndexes().has(index))
    if (start === null) {
      // Not a value, and not the end of the search: a real one can start inside this text
      pattern.lastIndex = found.index + 1
      continue
    }
    result += text.slice(copiedUpTo, start) + REDACTED_TEXT
    copiedUpTo = found.index + match.length
    if (match === '') pattern.lastIndex++
  }
  return result + text.slice(copiedUpTo)
}

export function redact(command: string, extraPatterns: string[] = []): string {
  let result = command

  for (const pattern of BUILTIN_PATTERNS) {
    result = redactBuiltin(result, pattern)
  }

  for (const extraPattern of extraPatterns) {
    try {
      result = result.replace(new RegExp(extraPattern, 'g'), REDACTED_TEXT)
    } catch {
      // Invalid regex — skip silently
    }
  }

  return result
}
