# Changelog

## [5.0.0](https://github.com/workscribe/cli/compare/v4.0.0...v5.0.0) (2027-01-02)

### ⚠ BREAKING CHANGES

* **summary:** `workscribe summary`, `export` and `context` no longer
show a saved agent summary in place of the template. Use `--agent` to
see it. In `context --json`, `summary` is always the template's story;
the saved summary moved to `agentSummary` and schemaVersion is 2.

Closes WOR-177
* the `workscribe profile` command and the
`capture.profiles` setting are removed. Rules for Go, Rust, Python,
Ruby, PHP, .NET and Java are built in; downloaded profiles in the data
folder are no longer read and can be deleted.

Closes WOR-171

### Features

* **capture:** add PowerShell tab completion for workscribe ([0eec391](https://github.com/workscribe/cli/commit/0eec39195d9d0483afec5f16787b77b0f75fb58f))
* **capture:** add the Git Bash spool hook ([0a0212f](https://github.com/workscribe/cli/commit/0a0212f572fdae01e56350211bcff172d264e59b))
* **capture:** add the PowerShell capture hook ([916926e](https://github.com/workscribe/cli/commit/916926e9214e505094df77ed005f320b2500b930))
* **capture:** count what the spool loses and keep it out of every copy ([578ba79](https://github.com/workscribe/cli/commit/578ba794717edbfbf8c7e07f11850c3c94b31249))
* **capture:** decrypt the PowerShell spool records the hook encrypts with DPAPI ([58d59e0](https://github.com/workscribe/cli/commit/58d59e0243650c9083bb91724bbffc060db3b966))
* **capture:** find the CLI and coding agents without which ([fabcc38](https://github.com/workscribe/cli/commit/fabcc38d9a0d46529dc3bed81fa9144b36f287f3))
* **capture:** import commands a shell spooled, with their own time ([2fd8bb9](https://github.com/workscribe/cli/commit/2fd8bb93ccb5504316384a185fa19349fca26b94))
* **capture:** install the PowerShell hook from init, status and uninstall ([daf5eb6](https://github.com/workscribe/cli/commit/daf5eb6bf42799caa88396fca626cb0a54e9685a))
* **capture:** keep the excluded folders where a spooling shell can read them ([d235026](https://github.com/workscribe/cli/commit/d2350266802f41f3b437be20aef8aadebcdac7bb))
* **capture:** list an AI session's commits from the reflog ([ddfcdbe](https://github.com/workscribe/cli/commit/ddfcdbe08d4405d07db481870697155797b36e5a))
* **capture:** read PowerShell commands by PowerShell's rules ([e6b5c9f](https://github.com/workscribe/cli/commit/e6b5c9f63a4663ed2bb064834ea07a648eceb1b1))
* **capture:** resolve package scripts to what they run ([ab6c0ec](https://github.com/workscribe/cli/commit/ab6c0ecf1617a1e3960a7fd43985b0e0cb229fcb))
* **db:** reclassify stored language commands ([ce97458](https://github.com/workscribe/cli/commit/ce97458654f43b62a5cebce2ad40f9996c72c53f))
* **hooks:** capture Claude Code's PowerShell tool commands ([ee9ad78](https://github.com/workscribe/cli/commit/ee9ad78b8217927133e30ab09003e8c4f7b7e924))
* **hooks:** install Claude Code and Antigravity hooks in the Windows shell's form ([c80d67b](https://github.com/workscribe/cli/commit/c80d67b95873327a479c494ac7a41393001d0bc5))
* **normalize:** classify language tools without a profile ([f237a97](https://github.com/workscribe/cli/commit/f237a97c8c4fa14755536d496215bbcb9d8f3e57))
* **normalize:** classify Windows and PowerShell commands ([20c68c7](https://github.com/workscribe/cli/commit/20c68c723c778f3e6ec34dc0f1e966558bc04925))
* **stack:** detect and store each project's stack ([3c687c2](https://github.com/workscribe/cli/commit/3c687c2e81e1ceba1994e573b063a6a18f5bd30e))
* **summary:** keep agent summaries apart from the template ([2ba29b3](https://github.com/workscribe/cli/commit/2ba29b30b81015e01cc866fae67a99d06d53f55d))
* **summary:** show language and kind of work per project ([a9fd3dc](https://github.com/workscribe/cli/commit/a9fd3dc401970c88ac70be05977a17d009d0be2b))
* **utils:** keep data in Windows app data folders ([f93a013](https://github.com/workscribe/cli/commit/f93a013edbcbbef88742443202e8d2f49ad66a32))

### Bug Fixes

* **capture:** address review of the Git Bash spool hook ([cddb97f](https://github.com/workscribe/cli/commit/cddb97f4da1e3dcddc8504bed574b2022a6f1851))
* **capture:** ask Windows PowerShell for its policy without pwsh 7's module path ([a892876](https://github.com/workscribe/cli/commit/a892876d53e2e808fe2d6948c371285d070df47e))
* **capture:** bound the decrypt batch and recheck the lease before importing ([3474a8a](https://github.com/workscribe/cli/commit/3474a8aab48f8c52931d177a6beb0d756c5da659))
* **capture:** charge the spool cap to the current file and make the Windows hook tests exact ([ac83e80](https://github.com/workscribe/cli/commit/ac83e80a7037dd7cf06d0eacb25d125e9e7fa8a3))
* **capture:** complete a bare double dash when PowerShell 5.1 passes an empty word ([0f2eea1](https://github.com/workscribe/cli/commit/0f2eea11925b563bcaf1a0eac64d95c68b30b4e5))
* **capture:** count spool losses once, and warn about an unreadable filters file ([d6daab3](https://github.com/workscribe/cli/commit/d6daab38db2ef63b2ba9f98f8de46c93c9de3938))
* **capture:** drop PSModulePath whatever its case, and say why a Windows ask failed ([c512c67](https://github.com/workscribe/cli/commit/c512c672789b70bd7c0729d49f44820424c54208))
* **capture:** drop the empty-word workaround and test options from the first letter ([4d474d2](https://github.com/workscribe/cli/commit/4d474d2d9f7f0e5e3bfd6b7acfd08974db673b90))
* **capture:** handle upgraded shells and key bindings in the bash hook ([5bd1c35](https://github.com/workscribe/cli/commit/5bd1c357bf9d397fb96d73ff204bacff6bcb4891))
* **capture:** keep bash capture working alongside other shell tools ([784c231](https://github.com/workscribe/cli/commit/784c2311f137490bd640cabd245cd2ea17d358c6))
* **capture:** make the spool import safe to resume, pause and share ([1d9fd56](https://github.com/workscribe/cli/commit/1d9fd5695f0453a9d91ec4e1cfa4595438c55ea0))
* **capture:** read a PowerShell call operator and workscribe groups ([a2ad316](https://github.com/workscribe/cli/commit/a2ad3161f66834a596322f2aabd9c8e26bc76949))
* **capture:** record whole lines in the bash hook ([de8cef9](https://github.com/workscribe/cli/commit/de8cef95fdfe14538c077f669aa13cc18379eb40))
* **capture:** refuse to edit a profile it cannot read, parse or trust ([6112397](https://github.com/workscribe/cli/commit/6112397420e9684c810fdf012a6d7a92097da5b5))
* **ci:** read an empty runner name as no runner in the Tests gate ([faf46c4](https://github.com/workscribe/cli/commit/faf46c49c9d9823ed2394623873577c410ec189a))
* **cli:** check the store folders for OneDrive, not the alerts folder ([27979a1](https://github.com/workscribe/cli/commit/27979a16210ea0034a2eab4f3fa3ec279145660d))
* **config:** save the config and the hooks' folder list under one lock ([9571473](https://github.com/workscribe/cli/commit/9571473a4e92a570fefefe96c737b291369fc25a))
* **hooks:** check a reported exit code of 0 against HEAD for commits ([e960454](https://github.com/workscribe/cli/commit/e96045454074c398f508faf9eb954501deb362f8))
* **hooks:** keep WSL's bash out of Git Bash detection and fix the Windows tests ([1f55d58](https://github.com/workscribe/cli/commit/1f55d58f22743a964c7ff8ac77d0b62b3c72abc2))
* **hooks:** read Antigravity commands as PowerShell on Windows ([099a103](https://github.com/workscribe/cli/commit/099a10310aa01df626f3fac8eb667c1daec54eac))
* **init:** count a Store alias as a command only when looking for PowerShell 7 ([fbd68ff](https://github.com/workscribe/cli/commit/fbd68ff9ae60a70b675ea9068026d4c0f5f9ebfa))
* **init:** find PowerShell 7 installed as a Store package ([365dd1d](https://github.com/workscribe/cli/commit/365dd1dafbd6e0aa5e172eaaffd4b97dafc5dd28))
* **normalize:** match whole tool names in the language rules ([1002529](https://github.com/workscribe/cli/commit/1002529b1f33498651102721833cbc09520d825e))
* **paths:** store repo-relative file paths with forward slashes on Windows ([a926e24](https://github.com/workscribe/cli/commit/a926e24e5d9e3df1dd0af3f7da77687b8e6c38bf))
* **paths:** update Windows test expectations and make the lookup tests use the project file ([b82274c](https://github.com/workscribe/cli/commit/b82274c05d3702b3bf4e349e7ff19920684d866b))
* **runtime:** survive locked files, piped stdin and warnings on Windows ([032ef1a](https://github.com/workscribe/cli/commit/032ef1a55e34cc4c432c177951add2dc30fbf12e))
* **smoke:** find the packed tarball in the folder, not in npm's output ([a02667d](https://github.com/workscribe/cli/commit/a02667d32ed06b56465f74012ac925b5b4684bb8))
* **smoke:** keep the smoke test from destroying what is on the machine ([44bc58e](https://github.com/workscribe/cli/commit/44bc58eb9d3dbaffa048443d2dc6d7297122a535))
* **uninstall:** address review findings on the marker ([560bc9a](https://github.com/workscribe/cli/commit/560bc9a423dc2520a00a3e99149a8740d35625f0))
* **uninstall:** keep capture off in shells that stay open ([663fa73](https://github.com/workscribe/cli/commit/663fa73058c14442ea272794cbd6df563ab12366))
* **uninstall:** keep capture off when init cannot resume it safely ([c9da1eb](https://github.com/workscribe/cli/commit/c9da1ebddae69e6fb340aeca60d25a0aeb42e91b))
* **uninstall:** skip the startup data jobs after an uninstall ([e47b14b](https://github.com/workscribe/cli/commit/e47b14bc9e865bdf1ea1c65d4ba1116b70e2ad40))
* **uninstall:** status opens nothing after uninstall; init sweeps the spool again ([9f25ff5](https://github.com/workscribe/cli/commit/9f25ff5a209a8453ad06aee361e4685b94bc4216))
* **utils:** join PATH candidates by the given platform ([acca6f4](https://github.com/workscribe/cli/commit/acca6f42f6ecc25e89cb4196322ed1e54da0ee21))
* **utils:** keep alerts in ~/.workscribe and settle a Windows store ([69271b3](https://github.com/workscribe/cli/commit/69271b39f33f5b56613b8dddd0c3ef7d516691ce))
* **utils:** keep an XDG store on Windows and check where folders lead ([5e341d3](https://github.com/workscribe/cli/commit/5e341d390c1154784195e4f973979e93d3dd4f56))
* **utils:** keep any XDG folder on Windows and its alerts file ([920fd1c](https://github.com/workscribe/cli/commit/920fd1c61560943dee35988db31f4a74470497fe))

### Performance Improvements

* **hook:** cut a millisecond from each PowerShell capture ([cf3b660](https://github.com/workscribe/cli/commit/cf3b660bf1906a11ff8826d0b1ea7e689b5b065e))

### Code Refactoring

* remove the profile system ([219de4c](https://github.com/workscribe/cli/commit/219de4c78498fcc4c742f503d818376dfd047097))

## [4.0.0](https://github.com/workscribe/cli/compare/v3.7.0...v4.0.0) (2026-12-03)

### ⚠ BREAKING CHANGES

* **summary:** run inside a project, export writes that project's
day to workscribe-<date>-<project>.md instead of
workscribe-<date>.md, and week tells only that project. A script that
reads the old file name or wants the whole week needs --all or
--output.

Closes WOR-199

### Features

* **capture:** record files created, deleted and renamed ([2acd59e](https://github.com/workscribe/cli/commit/2acd59e46f5db5306939eeb87ec7f1289fb3a0f7))
* **skill:** cover the whole day, and tell users when their skill is old ([d43ec67](https://github.com/workscribe/cli/commit/d43ec6794f5bf00ef41331a824a77ffb903b09f6))
* **summary:** attribute work run from a parent folder to its repo ([08c7e22](https://github.com/workscribe/cli/commit/08c7e22d712b62a5f05c04edc22497b73fe29132))
* **summary:** resolve the current directory to a scope of projects ([a39e591](https://github.com/workscribe/cli/commit/a39e5917ce1e44569566f3c231d247a5cd3ebd09))
* **summary:** scope week and export; --project posts only that project ([828d270](https://github.com/workscribe/cli/commit/828d270a334589602af170627e407652ea31cbe1))
* **summary:** show the current directory's work, --all and --project ([062ec6e](https://github.com/workscribe/cli/commit/062ec6e4dc799f2b109bf3e5a91c548d4b7002f7))

## [3.7.0](https://github.com/workscribe/cli/compare/v3.6.0...v3.7.0) (2026-11-30)

### Features

* **capture:** keep what Claude Code says each command is for ([8d33bc5](https://github.com/workscribe/cli/commit/8d33bc500496fe9194b7058d08b7e58c47be1c79))
* **cli:** add workscribe retention and tell people at init ([17ef764](https://github.com/workscribe/cli/commit/17ef764718d5ee57ea2766cec6736c8aefc07206))
* **cli:** remind people before the first removal ([2978c14](https://github.com/workscribe/cli/commit/2978c1479795e09e20f5841a28f3d40bfddfd47a))
* **cli:** run the removal of old data once a day ([63f1d68](https://github.com/workscribe/cli/commit/63f1d6855b8c8800fef5b6c1ef1826302975888f))
* **cli:** show the summaries saved for a day whose events were removed ([b000a44](https://github.com/workscribe/cli/commit/b000a44a7078fa12dc471e80d9c1d166c12a2e9d))
* **config:** add retention settings that fail closed ([50d7d62](https://github.com/workscribe/cli/commit/50d7d624edeb54917f6d14d0a0f553c5695562e2))
* **db:** clear removed text from the database file ([a14c672](https://github.com/workscribe/cli/commit/a14c67208cf32ce3a5c187e40df4cf29b160fdf9))
* **db:** keep each turn's recap of an agent session ([e4c7f3b](https://github.com/workscribe/cli/commit/e4c7f3b90928e494071964949c1984276497cc28))
* **db:** record the day each summary describes ([188a301](https://github.com/workscribe/cli/commit/188a301b03260090c4c7eda0cbdee4edb054f651))
* **db:** remove backups once they are older than the limit ([fb3050b](https://github.com/workscribe/cli/commit/fb3050bc0eb6b36cde77b67164885eceedf49e3f))
* **db:** remove events older than the retention limit ([2baa671](https://github.com/workscribe/cli/commit/2baa67160e3d18618acdd5b6d63a69d2c35d61d6))
* **db:** remove saved summaries on their own limit ([4a3aa6d](https://github.com/workscribe/cli/commit/4a3aa6d6e905100cbc11e91966134fdd737cf8c1))
* **normalize:** read the paths a read-only command looked at ([13afeca](https://github.com/workscribe/cli/commit/13afeca2b7f35e908fa9ad1a61c1b9582ddbbcfa))
* **summary:** ask git how much each commit changed ([f9cc6f0](https://github.com/workscribe/cli/commit/f9cc6f0196e5604790734678b9b4ff022b89d931))
* **summary:** ask git which read paths it ignores ([f48f0c3](https://github.com/workscribe/cli/commit/f48f0c383a83eae057fc360961bdab709888b8d0))
* **summary:** hint that Claude Code's recaps are off ([18d1074](https://github.com/workscribe/cli/commit/18d107416e56cd8134022593594f0f2b22c2b16e))
* **summary:** keep a command's intent out of output unless allowed ([f52e0fb](https://github.com/workscribe/cli/commit/f52e0fb3e66fd3fea47e6b627560a9cd0addf5d9))
* **summary:** say what the agent was doing on a quiet block ([5293137](https://github.com/workscribe/cli/commit/5293137b3bd19f4dde0eeba9ec5a76a77765a841))
* **summary:** tell commit hashes and drop durations from headings ([8ae99e0](https://github.com/workscribe/cli/commit/8ae99e02fc4566c59c00d016cae1244f4408a8b9))
* **summary:** tell commit sizes and the scripts that ran after them ([0eda860](https://github.com/workscribe/cli/commit/0eda86040bf93a089b96563c4ad2fa9426675b85))
* **summary:** tell each branch's work by who did it ([e6f9d3f](https://github.com/workscribe/cli/commit/e6f9d3fd024c92aa0ea6a8208a0657b7f60ebe03))
* **summary:** tell each turn's recap under its branch ([1de154a](https://github.com/workscribe/cli/commit/1de154a958c7a2ce39a98d312fa74efd86e9c715))
* **summary:** tell what was read and what a branch is about ([96a7b43](https://github.com/workscribe/cli/commit/96a7b4388abb5ce1a7207bdc98f32280f2275b5f))

### Bug Fixes

* **capture:** keep redact linear on a long run of whitespace ([90ed86f](https://github.com/workscribe/cli/commit/90ed86fb81ffd4c97a27b143814f478d781e6234))
* **cli:** warn before the VACUUM that upgrade runs with a removal ([2cfc4f0](https://github.com/workscribe/cli/commit/2cfc4f0dd1f3b8982af64751e7147992c31515c5))
* **config:** remove nothing when the config has lost the limits ([5898e67](https://github.com/workscribe/cli/commit/5898e6754889d97c15da67cd792afb630a81ba4f))
* **db:** count removal from the newest event, not from the clock alone ([236e905](https://github.com/workscribe/cli/commit/236e905a1e9541304404e85121cfc426883ba2ce))
* **db:** keep a summary's day when it is saved again ([60fb74d](https://github.com/workscribe/cli/commit/60fb74d93237fa22fe21e0d946b5e65c7393fd75))
* **db:** move stored stdin scripts out of exploring ([cf4c8de](https://github.com/workscribe/cli/commit/cf4c8de3df65758bfc54ea81b6d72ed78e2a2eec))
* **normalize:** treat a script read from stdin as a run, not a read ([097bcd6](https://github.com/workscribe/cli/commit/097bcd61757f81bae0bb74639daeaaf74f1e3ed7))
* **retention:** announce again when the announced date no longer holds ([5eb5b07](https://github.com/workscribe/cli/commit/5eb5b07a265f547c644155d91e307fd54f441fd7))
* **retention:** tell people once, follow edited limits, and say what happens to summaries ([32526cb](https://github.com/workscribe/cli/commit/32526cb7aa3a9352897dd8d28963961f11c80e24))

## [3.6.0](https://github.com/workscribe/cli/compare/v3.5.2...v3.6.0) (2026-11-22)

### Features

* **capture:** exclude directories from capture ([32f39e1](https://github.com/workscribe/cli/commit/32f39e11821cb843c8be9aa4f7a54c04ebc37e8b))
* **config:** remove the anonymous install telemetry ([d17c805](https://github.com/workscribe/cli/commit/d17c80577f5e7466cc9e1d9442295bd894ccbc44))

### Bug Fixes

* **capture:** redact secrets a command writes as plain text ([ec56c04](https://github.com/workscribe/cli/commit/ec56c041b98ca1a35661bfff6866b1d6530aa2ee))
* **capture:** redact secrets in infrastructure command forms ([cdf9c8f](https://github.com/workscribe/cli/commit/cdf9c8ff7ec8dede6109fe6851f8e2663b928cfa))
* **db:** scrub stored events and backups for infrastructure secrets ([d3b50b8](https://github.com/workscribe/cli/commit/d3b50b828b64d26df6157a8886de4279a1ebb823))
* **db:** scrub stored events for secrets written as plain text ([7fa982a](https://github.com/workscribe/cli/commit/7fa982aad884a6dd52ca00f4ef4b835bffee9425))
* **normalize:** don't read a masked exit code as a passing run ([572ca8f](https://github.com/workscribe/cli/commit/572ca8f54223f20c96aaba4170d8025da40c37eb))
* **normalize:** keep shell expansions out of dependency packages ([e5af837](https://github.com/workscribe/cli/commit/e5af8379db7ced1f0bd22c1fa207eec3de750ff3))
* **normalize:** read the tool after npx's own boolean flags ([57da79c](https://github.com/workscribe/cli/commit/57da79cf3f57d81f8b5c83cc31fcc8578d6e847e))
* **sessions:** cap active time of long-running commands ([ade1e4d](https://github.com/workscribe/cli/commit/ade1e4d86146799a502c76d02d8308cb4c685194))
* **summary:** never name a branch from a shell variable ([c955968](https://github.com/workscribe/cli/commit/c955968f811a0d847958a9253dfc6b25029154dd))
* **summary:** word a removal that names no package as removed ([be1c32c](https://github.com/workscribe/cli/commit/be1c32cb073a93aa1080b5e8fe59eee767864ba4))

## [3.5.2](https://github.com/workscribe/cli/compare/v3.5.1...v3.5.2) (2026-11-19)

## [3.5.1](https://github.com/workscribe/cli/compare/v3.5.0...v3.5.1) (2026-11-19)

### Bug Fixes

* **capture:** keep branch moves and redact more secret forms ([053e1e3](https://github.com/workscribe/cli/commit/053e1e3d35e25b5808d34c32b12fd1dac98b849d))
* **capture:** redact credentials assigned in code and scrub backups ([16f9be0](https://github.com/workscribe/cli/commit/16f9be0f4e65fa8863816d99179e7fcb71f00625))

## [3.5.0](https://github.com/workscribe/cli/compare/v3.4.1...v3.5.0) (2026-11-19)

### Features

* **capture:** capture Antigravity commands and edits through its hooks ([2aff120](https://github.com/workscribe/cli/commit/2aff1209c64360e44d27539dd8a01fb5fabc084b))
* **capture:** merge one action seen by two capture paths into one event ([f8ab207](https://github.com/workscribe/cli/commit/f8ab207dce49b500f11bc7bfdc09fd4a1965eede))

### Bug Fixes

* **capture:** attach Aider's prompt only to Aider sessions ([965bc0d](https://github.com/workscribe/cli/commit/965bc0d1c0b9949232c233e6bf9f33967a686f0d))
* **cli:** escape quotes in generated shell completion descriptions ([e7c30b9](https://github.com/workscribe/cli/commit/e7c30b9147588a4768f20d943b34e2d26704959f))

## [3.4.1](https://github.com/workscribe/cli/compare/v3.4.0...v3.4.1) (2026-11-15)

### Bug Fixes

* **capture:** store commands without heredoc bodies ([2d38063](https://github.com/workscribe/cli/commit/2d380636a950ce41a3433b368ebf7f12893098d7))

## [3.4.0](https://github.com/workscribe/cli/compare/v3.3.0...v3.4.0) (2026-11-15)

### Features

* **capture:** store a failed command with no exit code as -1 ([bbfff6e](https://github.com/workscribe/cli/commit/bbfff6e7a60e4629e45e389ae7a45a1fe1a5165c))

### Bug Fixes

* **summary:** say tests ran when the latest run has no exit code ([96937e9](https://github.com/workscribe/cli/commit/96937e9da3234efdb63c709afafa7b4c4ca5789d))

## [3.3.0](https://github.com/workscribe/cli/compare/v3.2.0...v3.3.0) (2026-11-15)

### Features

* **capture:** record Claude Code edits, session endings and recaps ([2ec26ac](https://github.com/workscribe/cli/commit/2ec26ac636bc00f1e707a45ebac195d1e81caa58))
* **capture:** record line counts on edits and add up repeated saves ([c376206](https://github.com/workscribe/cli/commit/c376206af736d66c0e8f266a2fb50f535c06807a))
* **context:** say who changed a file and what agents touched it ([2e58c2e](https://github.com/workscribe/cli/commit/2e58c2e8a6243b175d8462939b75fd46e3d3de33))
* **db:** scrub secrets from stored agent recaps ([59de6d7](https://github.com/workscribe/cli/commit/59de6d793527c530b38da3d9d4a4e70bb26208ce))
* **history:** add the workscribe history command ([d038d25](https://github.com/workscribe/cli/commit/d038d25c398183c1ac455f56f77d343e7c7a4b4c))
* **history:** read a repo's git commands, moves and recovery ([90f6a21](https://github.com/workscribe/cli/commit/90f6a21e1d9a84be39c2d6b635b47c855b9a68b8))
* **sessions:** add counts and opt-in recaps to agentSessions ([50061c6](https://github.com/workscribe/cli/commit/50061c62498ffb8bdf3a98748cf525c8c6359927))
* **summary:** tell what changed and what the agent said in the story ([c5def56](https://github.com/workscribe/cli/commit/c5def56c030cd38dcf4e5a5185fa126ffb021fbc))

### Bug Fixes

* **summary:** leave failed pushes out of the template summary ([0262aa3](https://github.com/workscribe/cli/commit/0262aa3353c7e73891ac5b88acb2a82b6ceb696a))

## [3.2.0](https://github.com/workscribe/cli/compare/v3.1.0...v3.2.0) (2026-11-07)

### Features

* **normalize:** keep read-only commands out of summaries ([5bb6cff](https://github.com/workscribe/cli/commit/5bb6cffb901be26edd3d341b3a7ec6340b87dba4))
* **summary:** name agents and count their sessions ([20e90bf](https://github.com/workscribe/cli/commit/20e90bfc85c0e2701f7f61814d8d383136eb02be))

## [3.1.0](https://github.com/workscribe/cli/compare/v3.0.1...v3.1.0) (2026-11-06)

### Features

* **summary:** add copy-ready plain text output ([a995022](https://github.com/workscribe/cli/commit/a99502253e571eadeedf8cdcd334721379d751d4))

### Bug Fixes

* **capture:** redact by default and keep compound commands intact ([8db3b01](https://github.com/workscribe/cli/commit/8db3b017cd057a50b4a5cd273505dd6e1d517602))
* **capture:** redact secrets in common command forms ([dc51135](https://github.com/workscribe/cli/commit/dc511355fcab0e613225c5dad4698e9b7661406f))
* **capture:** scrub secrets from events already stored ([efc28bc](https://github.com/workscribe/cli/commit/efc28bc0d8dadae420b4c9ea8499aedbe5fec74f))

## [3.0.1](https://github.com/workscribe/cli/compare/v3.0.0...v3.0.1) (2026-11-05)

### Bug Fixes

* **shell:** capture every terminal command in zsh and bash ([71a8b94](https://github.com/workscribe/cli/commit/71a8b94812afefbc001e7aaa91f6001d59490414))

## [3.0.0](https://github.com/workscribe/cli/compare/v2.1.0...v3.0.0) (2026-11-05)

### ⚠ BREAKING CHANGES

* **sessions:** once the upgrade has dropped the old session tables,
Workscribe 2.1 and earlier can't use the database (undo, clear, the
week and context fail). To downgrade, restore the backup taken before
the upgrade first.

Closes WOR-151
* **sessions:** sessions --json is at schemaVersion 2. Sessions are
project threads that overlap within a block, repoName is the project's
name, and a key a previous version listed may match no thread in
sessions summary set.

Closes WOR-147

### Features

* **capture:** link agent commands to the conversation they came from ([2330140](https://github.com/workscribe/cli/commit/23301409034f2c0c2ba59c8b33e03c4c97f060b9))
* **capture:** link new events to their project, branch and file ([b529c29](https://github.com/workscribe/cli/commit/b529c29fc3b4793ffe71a8ad8b4b3292d5d33efd))
* **context:** answer from the file's own project thread ([8885931](https://github.com/workscribe/cli/commit/888593172474a27d84300d726a89f5915e819eaa))
* **db:** anchor existing summaries in a one-time upgrade ([fb8d237](https://github.com/workscribe/cli/commit/fb8d237813bdf9347710d742c423f6b5a2632e49))
* **db:** back up and upgrade stored data with resumable jobs ([8383276](https://github.com/workscribe/cli/commit/838327671bcc787d2b03f4f6a31361f379132144))
* **db:** index events by project and time ([a793792](https://github.com/workscribe/cli/commit/a793792def02b5e9ab8e77c4dd9eaeab540b2a9b))
* **db:** let a data job gather outside the write lock ([1e42637](https://github.com/workscribe/cli/commit/1e426376239a16b66069f4d212bf9dabf684ad36))
* **db:** link stored history to projects in a one-time upgrade ([3363269](https://github.com/workscribe/cli/commit/3363269aef2c0af34e2ce119c46928392085a850))
* **sessions:** build work blocks and project threads for each day ([3eb7bea](https://github.com/workscribe/cli/commit/3eb7bea77295b723c14e39bcd03049ccfd436b1c))
* **sessions:** find the work block that holds an event ([f8d066e](https://github.com/workscribe/cli/commit/f8d066e977d0e684992c2903eb9a6e38aa85d19c))
* **sessions:** list and save summaries by project thread ([5b6488b](https://github.com/workscribe/cli/commit/5b6488b01900f68905bfa5a8716266e3ae5971bc))
* **summary:** add branches and commit times to the summary data ([93b7c31](https://github.com/workscribe/cli/commit/93b7c31af42b8f0f8ea05d92dee8445bbfe0e4ac))
* **summary:** anchor saved summaries to the events they describe ([bf7089c](https://github.com/workscribe/cli/commit/bf7089cc2345f3dd0d563508d61776f0c5b27bde))
* **summary:** tell branch moves and export the same day as summary ([f9d5a47](https://github.com/workscribe/cli/commit/f9d5a47d2969a294e3c418e4b862b0d186de5283))
* **summary:** tell each session as a story, branch by branch ([6793442](https://github.com/workscribe/cli/commit/67934425ac9ea48f13b3dad6495999e51162810e))
* **summary:** tell the day by project thread in summary and export ([d043d97](https://github.com/workscribe/cli/commit/d043d97485a95de5d7c9b5071f1cd72970c225f9))
* **tickets:** link work to the tickets its branches and commits name ([ac40ccb](https://github.com/workscribe/cli/commit/ac40ccb68d02889a04e9ac9c81539f6010d4f41c))
* **week:** tell the week by project, then branch ([5e88dd3](https://github.com/workscribe/cli/commit/5e88dd31890108e5568a07590ef9f87b4e6e5272))

### Bug Fixes

* **capture:** record commit repo and message, packages, agent outcomes ([06eb501](https://github.com/workscribe/cli/commit/06eb50146e06f561e9635c855aa249ba0d9e94ea))
* **db:** count the last N days from an exact cutoff ([385100a](https://github.com/workscribe/cli/commit/385100a87b2dda0bedffb92dd8af768af5279603))
* **db:** keep the data folder private however it was created ([5219d85](https://github.com/workscribe/cli/commit/5219d8515752929eac85c68c1e46d689bc51dec9))
* **db:** let undo and clear delete events already grouped into sessions ([2a4757b](https://github.com/workscribe/cli/commit/2a4757b4bc8e595872e37f588543556c218b08a7))
* **paths:** stop fresh installs switching to a new data folder ([a659a03](https://github.com/workscribe/cli/commit/a659a0350215b8cc4d87833c5f195e4a2193e337))

### Code Refactoring

* **sessions:** drop the old linear sessions ([ebcbf71](https://github.com/workscribe/cli/commit/ebcbf71650a35db5f7bac614f2f2c1797992573f))

## [2.1.0](https://github.com/workscribe/cli/compare/v2.0.1...v2.1.0) (2026-10-28)

### Features

* **context:** add file details and on-demand grouping to context --file ([db457b1](https://github.com/workscribe/cli/commit/db457b103e805300820a7b4c65587285aaff213e))

## [2.0.1](https://github.com/workscribe/cli/compare/v2.0.0...v2.0.1) (2026-10-28)

### Bug Fixes

* **capture:** name repos the same way in capture, notes and context ([ee98fd8](https://github.com/workscribe/cli/commit/ee98fd8b8f674ca72752aa813ee67d2f0e1de299))
* **uninstall:** stop leftover completions and Claude hooks erroring ([ace29ee](https://github.com/workscribe/cli/commit/ace29ee02625a24d57befe16e00ac9e4f61d502f))

## [2.0.0](https://github.com/workscribe/cli/compare/v1.15.6...v2.0.0) (2026-10-27)

### ⚠ BREAKING CHANGES

* **summary:** AI providers (Anthropic, OpenAI, Gemini, Groq,
OpenAI-compatible and Ollama) are removed. The ai.* and summary.engine
settings no longer have any effect and can't be set; summaries use the
offline template engine. For AI-written summaries, run
`workscribe skill install` and ask your coding agent. Run
`workscribe init` to remove the old settings. See
docs/site/migrating-to-2.md.

Closes WOR-117

### Features

* **capture:** classify compound agent commands by their main step ([cf7ac94](https://github.com/workscribe/cli/commit/cf7ac946ff11bcfc860b8c0bf0318d4c5cc63bca))
* **cli:** add versioned --json output to sessions and events ([7366165](https://github.com/workscribe/cli/commit/7366165de8707b3a63fe87cfd5b7ee580b61c0f2))
* **skill:** add the Workscribe agent skill and summary write-back ([25817dc](https://github.com/workscribe/cli/commit/25817dc5643f39a7d6b64267f8810db5f6c2b08c))
* **skills:** install the agent skill into coding agents ([6a75a5b](https://github.com/workscribe/cli/commit/6a75a5b2e48d8952b2a4e5bb114b2f14e1c5d766))
* **summary:** add offline template engine and per-engine store ([2c26257](https://github.com/workscribe/cli/commit/2c26257002a002a27f9d6ff2b905f143d40f7975))
* **summary:** prefer a saved agent-skill summary per session ([b43a06c](https://github.com/workscribe/cli/commit/b43a06c731b37fbc899516b382a00ae8d9e230d7))
* **summary:** remove AI providers in favor of the template and skill ([9aa8bf7](https://github.com/workscribe/cli/commit/9aa8bf7b0b031d007580aa431485b1458a08f8f0))

### Bug Fixes

* **capture:** keep Workscribe's own commands out of capture ([b182382](https://github.com/workscribe/cli/commit/b1823822c858049ff9df8cce6ca2ee3a52c1bc61))
* **normalize:** capture whole git commit messages ([5500f5a](https://github.com/workscribe/cli/commit/5500f5a1fbfa3349f1ea4a26f1b5bdec96757ef3))
* **normalize:** skip git push flags and mark dependency removals ([3326627](https://github.com/workscribe/cli/commit/3326627d5e6c0c6d934afdd5b5e9694bd13a08e7))

## [1.15.6](https://github.com/workscribe/cli/compare/v1.15.5...v1.15.6) (2026-10-14)

### Bug Fixes

* retry version-consistency check instead of failing on a race ([8665996](https://github.com/workscribe/cli/commit/8665996568d1b19d4556b55c7139ef25f038f1e7))

## [1.15.5](https://github.com/workscribe/cli/compare/v1.15.4...v1.15.5) (2026-10-14)

## [1.15.3](https://github.com/workscribe/cli/compare/v1.15.2...v1.15.3) (2026-10-13)

### Bug Fixes

* deepMerge shares nested object references with DEFAULTS instead of cloning ([790ebc0](https://github.com/workscribe/cli/commit/790ebc0f56936249ab2595c2770d8d71874154b5))
* raw crash on disk errors in getDb() and any other command ([b15898e](https://github.com/workscribe/cli/commit/b15898e495bfc880c33fe30832a52e23fba00907))

## [1.15.2](https://github.com/workscribe/cli/compare/v1.15.1...v1.15.2) (2026-10-13)

### Bug Fixes

* don't let a disk-write failure in ensureTelemetryFallback crash the CLI ([19f705e](https://github.com/workscribe/cli/commit/19f705e0d85427f15387202d93ea25715df565e7))
* don't mark telemetry ping successful on a non-2xx response ([8779be0](https://github.com/workscribe/cli/commit/8779be045131eab54867c540bbbe4cfd7d0935d9))
* don't report weekly summary/digest as failed when only the cache or webhook step fails ([1060ad2](https://github.com/workscribe/cli/commit/1060ad2df4713cd01a2a0c4b4631d4431d000fe1))

## [1.15.1](https://github.com/workscribe/cli/compare/v1.15.0...v1.15.1) (2026-10-06)

### Bug Fixes

* stop alert check from firing during shell init ([74166be](https://github.com/workscribe/cli/commit/74166be45b4808682847d767672b7140e9cd3bc6))

## [1.14.2](https://github.com/workscribe/cli/compare/v1.14.1...v1.14.2) (2026-10-03)

### Bug Fixes

* register zsh completion via compdef and stop duplicate rc-file inserts ([0df8645](https://github.com/workscribe/cli/commit/0df86456fe0c9a8da980f2d285b89917c6c71b51)), closes [#compdef](https://github.com/workscribe/cli/issues/compdef)

## [1.14.1](https://github.com/workscribe/cli/compare/v1.14.0...v1.14.1) (2026-10-02)

### Bug Fixes

* pin node interpreter alongside binary path in both hook mechanisms ([139561b](https://github.com/workscribe/cli/commit/139561bdac317fd5c91e3b4d6bfe4433f0ad67ab))
* run the Node version guard before anything can load node:sqlite ([4b52657](https://github.com/workscribe/cli/commit/4b526578e699097ea41eccdd0e90276963646633))

## [1.14.0](https://github.com/workscribe/cli/compare/v1.13.0...v1.14.0) (2026-08-29)

### Features

* add `--json` output to `workscribe context` ([8212c72](https://github.com/workscribe/cli/commit/8212c7202cb0f6645dfe0dbfbba4678dd41a1bcb))
* add `git.qualifyRepoName` to disambiguate repos with colliding names ([68f4601](https://github.com/workscribe/cli/commit/68f4601fc7d572c582df7eba85ca21f46a22448f))

## [1.13.0](https://github.com/workscribe/cli/compare/v1.12.0...v1.13.0) (2026-08-27)

### Features

* add Gemini and Groq AI providers (WOR-12) ([2145968](https://github.com/workscribe/cli/commit/21459684dd1b38a7a38426bd0e51180ed6cf113d))
* core CLI changes for IDE integration (WOR-11) ([ecd73da](https://github.com/workscribe/cli/commit/ecd73da837b4d92654aa5a53a30a0fa39b13f777))
* **WOR-75:** resolve workscribe binary path at init time ([2b22c21](https://github.com/workscribe/cli/commit/2b22c2105499c91f75ac98ee2cfba471fa8effe0))
* **WOR-76:** AI session secret detection with shell hook alerts ([e5fb735](https://github.com/workscribe/cli/commit/e5fb735b3ba5e897ca9a85ecac0be52d73ded278))
* **WOR-77:** AI tool registry expansion and resolver layer ([eda9054](https://github.com/workscribe/cli/commit/eda905434bb476e9bf11be99162e87e6294c61f6))
* workscribe context command (WOR-82) ([ced357c](https://github.com/workscribe/cli/commit/ced357cfac02baf9f3ecc45695a4f825552155f5))

### Bug Fixes

* session grouping v2 — multi-repo gap threshold and IDE idle reset (WOR-72) ([171b896](https://github.com/workscribe/cli/commit/171b8969b89b5bbf28aebbb3a721fffd81eb35a0))
* **WOR-35:** correct Aider history regex to match actual #### format ([59dcd1b](https://github.com/workscribe/cli/commit/59dcd1b0a7b03587081bb8412f7afac7b046644c)), closes [#916](https://github.com/workscribe/cli/issues/916)
* **WOR-74:** redact credentials embedded in connection string URLs ([f533a5e](https://github.com/workscribe/cli/commit/f533a5eaab879a20f2cd14c51e15f01460a18c3b))
* **WOR-80:** version-manager-aware Node 22 upgrade message ([84f050e](https://github.com/workscribe/cli/commit/84f050ec6fd8203ffe413981d3252dc9d4a63238))
* **WOR-81:** exclude long-running commands from idle gap calculation ([1a13029](https://github.com/workscribe/cli/commit/1a13029db8b695902b510bd2b3ed2767924dd168))

## [1.12.0](https://github.com/workscribe/cli/compare/v1.11.0...v1.12.0) (2026-08-22)

### Features

* world-class CLI improvements (W-01) ([7893434](https://github.com/workscribe/cli/commit/7893434945a8c2fa11f48196cebc54d0fa73dcf9))

### Bug Fixes

* improve profile suggest output accuracy ([ac62eb8](https://github.com/workscribe/cli/commit/ac62eb8a0916322e02efae897ba95dfc40bba7e7))

## [1.11.0](https://github.com/workscribe/cli/compare/v1.9.0...v1.11.0) (2026-08-22)

### Features

* improve summary quality and add excluded-events transparency ([4cb38d6](https://github.com/workscribe/cli/commit/4cb38d6f7d5a6b8bccbf0424aced8607e9872630))
* improved init onboarding UX with step indicators, hook explanation, and API key validation ([38008d2](https://github.com/workscribe/cli/commit/38008d219c824d9e3d90db52b77f5674836a14bc))
* **WOR-10:** add workscribe note for session annotations ([1d4a216](https://github.com/workscribe/cli/commit/1d4a216db59fc407d5890d6697594ea72818cf2c))
* **WOR-40:** implement 13-category semantic vocabulary ([73ef6d7](https://github.com/workscribe/cli/commit/73ef6d7dc26268b5e194240cb7957ac0b393206a))
* **WOR-41:** profile pack system with remote registry ([dfd661d](https://github.com/workscribe/cli/commit/dfd661d29d4b54057288af52f6c4a1f9e9f26e39))
* **WOR-9:** add workscribe week command for weekly digest ([567f22b](https://github.com/workscribe/cli/commit/567f22b09e0e75f3898bcf007096ae3df1500af8))

### Bug Fixes

* address three security issues from architectural review ([7ae4a04](https://github.com/workscribe/cli/commit/7ae4a04bd852ec8026a70be89849e724555e2571))
* **F-04:** add actionable Node version guard on startup ([8e56d57](https://github.com/workscribe/cli/commit/8e56d5763276bc30c87154008e58bddaa3b460e4))

## [1.7.2](https://github.com/workscribe/cli/compare/v1.7.1...v1.7.2) (2026-08-09)

## [1.7.1](https://github.com/workscribe/cli/compare/v1.8.0...v1.7.1) (2026-08-09)

## [1.7.0](https://github.com/workscribe/cli/compare/v1.6.2...v1.7.0) (2026-06-09)

## [1.6.2](https://github.com/workscribe/cli/compare/v1.6.1...v1.6.2) (2026-05-31)

## [1.6.1](https://github.com/workscribe/cli/compare/v1.6.0...v1.6.1) (2026-05-28)

### Features

* include OS username in Slack webhook sender name ([2605978](https://github.com/workscribe/cli/commit/2605978a36e6728a68e19caccbfefaa4a0bd5c7a))

### Bug Fixes

* embed OS username in Slack message body ([8184c3a](https://github.com/workscribe/cli/commit/8184c3aa493f58ef76e6e1406cb115605c0ac23f))

## [1.6.0](https://github.com/workscribe/cli/compare/v1.5.0...v1.6.0) (2026-05-28)

### Features

* classify npx commands and add lint_run category ([3e28886](https://github.com/workscribe/cli/commit/3e2888602fc0f245ff215bdb0457cf50adc1c102))
* complete Slack integration ([9933f52](https://github.com/workscribe/cli/commit/9933f52360a1a145348636a14715d729f8891699))
* dependency inference, JSON summary output, and new event categories ([025dc48](https://github.com/workscribe/cli/commit/025dc4866c1c9d48efdc372a9af71d128a8f6ef8))

## [1.5.0](https://github.com/workscribe/cli/compare/v1.4.0...v1.5.0) (2026-05-28)

### Features

* add bun support and fix yarn/pnpm test_run metadata ([2cd7689](https://github.com/workscribe/cli/commit/2cd76896bd776b900d874cf84a0d6bbad9c8514b))
* add code_search, code_read, file_ops categories ([582be71](https://github.com/workscribe/cli/commit/582be71c7c40642c7c935682bc5ed9b562066e09))
* add workscribe clear command to delete events for a date ([ff16c2c](https://github.com/workscribe/cli/commit/ff16c2c4b7baea4a1d489ec40d92bafc889ad1b7))
* refine AI summary payload and system prompt ([42ea030](https://github.com/workscribe/cli/commit/42ea030b22ee4ad045f037a143b86a4b5fe88fa4))

## [1.4.0](https://github.com/workscribe/cli/compare/v1.3.0...v1.4.0) (2026-05-28)

### Features

* AI session capture phase 2+3 — hook integration and git snapshot ([c0dbfad](https://github.com/workscribe/cli/commit/c0dbfad59cdb746fe5ac57554eb35ad1cb4fb053))
* ai_session display badge in events log ([f08f8b7](https://github.com/workscribe/cli/commit/f08f8b70e29e40d1df2d958ecceae44d24bbad7c))

### Bug Fixes

* built-in workscribe filter, git -C support, environment event exclusion ([e48b914](https://github.com/workscribe/cli/commit/e48b914c8f26ade30b0b41e9b0c8450bb29d9367))

## [1.3.0](https://github.com/workscribe/cli/compare/v1.2.2...v1.3.0) (2026-05-28)

### Features

* AI session capture phase 1 — registry-driven normalize rules ([dfbf0a1](https://github.com/workscribe/cli/commit/dfbf0a1e241893cd917167daec0b461b6f0baf51))

## [1.2.2](https://github.com/workscribe/cli/compare/v1.2.1...v1.2.2) (2026-05-27)

## [1.2.1](https://github.com/workscribe/cli/compare/v1.2.0...v1.2.1) (2026-05-27)

### Bug Fixes

* always render session heading from data, not from AI output ([a5d6321](https://github.com/workscribe/cli/commit/a5d6321baed3ba3a6902f6f848bf09a20627f425))

## [1.2.0](https://github.com/workscribe/cli/compare/v1.1.3...v1.2.0) (2026-05-27)

### Features

* pre-IDE integration work items ([7542d0f](https://github.com/workscribe/cli/commit/7542d0f9f075f0ba462e065e9f3b5a90cf4e8684))

## [1.1.3](https://github.com/workscribe/cli/compare/v1.1.2...v1.1.3) (2026-05-27)

### Bug Fixes

* improve summary quality for local models ([1c1d477](https://github.com/workscribe/cli/commit/1c1d477c260f03745930446586c4fdd9ed30a095))

## [1.1.2](https://github.com/workscribe/cli/compare/v1.1.1...v1.1.2) (2026-05-27)

### Bug Fixes

* ensure version is always fresh at build time ([4b8dc63](https://github.com/workscribe/cli/commit/4b8dc63b977353895be370c9ecb44e349b11a256))

## [1.1.1](https://github.com/workscribe/cli/compare/v1.1.0...v1.1.1) (2026-05-27)

### Bug Fixes

* read version from package.json at build time via tsup define ([7e0e130](https://github.com/workscribe/cli/commit/7e0e130c21a7e0912e2c9c85f46eee4ea245ad65))

## [1.1.0](https://github.com/workscribe/cli/compare/v1.0.2...v1.1.0) (2026-05-27)

### Features

* add workscribe pause and resume commands ([9e7a9aa](https://github.com/workscribe/cli/commit/9e7a9aa1f3abc71ad618e6475329cea2d880167b))

## [1.0.2](https://github.com/workscribe/cli/compare/v1.0.1...v1.0.2) (2026-05-27)

## [1.0.1](https://github.com/eldrego/workscribe/compare/v1.0.0...v1.0.1) (2026-05-27)

### Bug Fixes

* security hardening across capture, storage, and AI providers ([4a5b55e](https://github.com/eldrego/workscribe/commit/4a5b55e64e302102e364556b64d93cbd5afd12a9))

## [1.0.0](https://github.com/eldrego/chronicle/compare/v0.2.1...v1.0.0) (2026-05-24)

### ⚠ BREAKING CHANGES

* rename application from Chronicle to Workscribe

### Features

* rename application from Chronicle to Workscribe ([71646db](https://github.com/eldrego/chronicle/commit/71646db95553467ff9b3c79e870f012abf582dd5))

## [0.2.1](https://github.com/eldrego/workscribe/compare/v0.2.0...v0.2.1) (2026-05-24)

## 0.2.0 (2026-05-24)

### Features

* initial Workscribe MVP ([4dd2d4c](https://github.com/eldrego/workscribe/commit/4dd2d4cd719ea19180836f79c62c9818f71bcd9a))

### Bug Fixes

* correct shell hook path for global npm install ([855133d](https://github.com/eldrego/workscribe/commit/855133de27492f1feba142b9d063069b4b516423))
* set publishConfig access to public for scoped package ([c5c725e](https://github.com/eldrego/workscribe/commit/c5c725edc47d88949fdd1d61a4f27216d2ba5883))

All notable changes to this project will be documented in this file.
