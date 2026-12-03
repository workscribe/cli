// Go, Rust, Python, Ruby, PHP, .NET and Java commands (WOR-170). These were the language profiles in the registry
// (`workscribe-profiles`), which only applied once a user installed them; they are built in now. `patterns.ts` puts them
// ahead of its generic rules (`mvn`, `python x.py`), which would otherwise take these commands first. A new language is a
// new file here and one line below. A pattern ends in `(?![\w-])`, not `\b`, so a binary named `air-quality` isn't
// taken for `air`. First match wins, and no language's rules overlap another's.
import type { Rule } from '../rule'
import { DOTNET_RULES } from './dotnet'
import { GO_RULES } from './go'
import { JAVA_RULES } from './java'
import { PHP_RULES } from './php'
import { PYTHON_RULES } from './python'
import { RUBY_RULES } from './ruby'
import { RUST_RULES } from './rust'

export const LANGUAGE_RULES: Rule[] = [
  ...PYTHON_RULES,
  ...GO_RULES,
  ...RUST_RULES,
  ...RUBY_RULES,
  ...PHP_RULES,
  ...DOTNET_RULES,
  ...JAVA_RULES,
]
