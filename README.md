# Typerun

Type the words under an orange runner’s feet. Your keystrokes set the pace.

## Run locally

Run `node preview.mjs` and open http://127.0.0.1:5173. No installation or build step is needed. Run `node --test` for engine, motion, gameplay, menu and persistence regressions. GitHub Actions runs the tests on pushes and pull requests.

## How to play

Select **Next word** and type the underlined word. Space or Enter submits; Backspace corrects letters before submission. Matching letters move the runner forward. Case is flexible. Pasting and multiword entries are not accepted.

- **Story** starts at *The door in the woods* and cycles through eight stories. Include punctuation.
- **Words** draws batches of 50 words from Monkeytype’s English 200 list. Every target is lowercase, with no punctuation or immediate repeat. Finishing a batch, like finishing a story, advances without counting a fall.

During play, press **Tab** to restart immediately or **Shift+Tab** to move focus backward. Press **Esc** or select **Settings** to pause. The same menu contains Game, Fall rule, Minimum accuracy, Sound, help and restart. In the menu, Tab moves between controls; arrow keys select radio options or adjust the slider. Esc backs out of help or cancels a confirmation. At Settings, Esc or **Resume game** returns to your partial word. Hiding the page during play also opens Settings; coming back does not restart the clock.

### Daily Story

Select **Daily Story**, choose **Daily** in Settings, or open `?mode=daily`. Everyone gets the same fable for each UTC date. The seven fables rotate weekly in order, starting with *The Hare and the Tortoise* on December 22, 2026. An untouched challenge refreshes at UTC midnight; once typing starts, that run keeps its original date until completion or restart.

The passages are lightly adapted from Aesop’s fables in George Fyler Townsend’s translation ([Project Gutenberg, ebook 21](https://www.gutenberg.org/ebooks/21)). The display uses lowercase, straight quotes and apostrophes, and hyphens in place of long dashes. Capitalization is optional. Smart and straight quotation marks and apostrophes match, but missing or incorrect punctuation costs accuracy. Mistakes can trip the runner but never cause a fall. Tab restarts Daily only while the typing field has focus.

Finish the fable to see accuracy first, followed by your streak and WPM. **Play again** allows unlimited retries. Only completed runs count: this browser keeps the best accuracy for each UTC date, breaking exact ties by WPM. An unfinished or worse retry cannot replace a best. Consecutive completed UTC dates build a streak; replaying a date does not add a day. Yesterday’s streak remains active until today ends. Records stay in local storage until cleared, or only on the current page if storage is unavailable. Daily does not change your practice best or fall settings.

**Copy result** copies the latest run’s accuracy, streak, WPM, challenge and Daily link. If clipboard access is unavailable, select and copy the displayed text instead.

### Fall rules

**Minimum accuracy** starts at 85%. Accuracy compares character positions in submitted words plus the letters currently typed. Missing and extra submitted letters count as errors. From the first keystroke of each story or batch, you have five active seconds to recover accuracy. After that, dropping below the minimum causes a fall, even mid-word or while idle. Meeting it exactly is safe. At 100% there is no grace; at 0% accuracy never causes a fall. Slider edits save immediately without restarting. A paused game enforces the new minimum on resume.

**Consecutive mistakes** counts submissions, not unsubmitted letters. A mistake trips the runner; three wrong submissions in a row cause a fall. A correct word clears the count. The slider is disabled but keeps its value.

Changing game or fall rule restarts the session, with confirmation after typing begins. Cancel keeps the partial word and settings. Your game, rule, threshold and sound preference stay on this device. Sound starts off. Landing resets accuracy, grace and streak. Input unlocks at impact: typing helps the runner get back up without losing submissions or partial words.

## Session stats

WPM counts correct submitted words per active minute, not five-character units. A word the runner trips over can add distance but not speed. The session clock starts with typing, stops during pauses and airborne transitions, and resumes at impact. Grace starts separately on each line. Both clocks use real active time regardless of frame rate. After ten correct submissions, displayed WPM is eligible for a local best. Tab and the Settings restart button both start you over at story 01 or a fresh batch, keeping your fall rule and local best. The button asks for confirmation; Tab does not. Older distance-based records are not imported.

## Ranked Daily Story — staging only

The checked-in `dist/ranked-config.js` is blank. Keep it that way in the public build. No vendor SDK is tracked or required for ordinary play. With blank configuration, account and leaderboard controls are hidden and no Auth SDK or backend request is made. Do not deploy this experiment publicly, change DNS, or replace the existing website.

### What the experiment does

A configured staging copy offers **Leaderboard** from every game. The annual top 100 is readable without signing in. The server supplies the current UTC year. Proposed ordering is days played, then average daily-best accuracy, then average daily-best WPM. A daily best favors accuracy first and WPM on a tie. This is a friendly comparison, not a fraud-proof contest or an approved final ranking policy.

Google sign-in is separate from joining. Joining publishes a server-generated alias and ranked statistics, never a player-entered name or email in the board. Leaving hides results across all years without deleting them. Deleting the user through Supabase Auth administration cascades to their ranked records. Signing out is not opting out. Only **Start ranked Daily Story** starts a server-scored run. Finish or restart an in-progress guest game first. Ordinary Daily, Play again, and practice remain local. Restarting, switching games or changing accounts disarms the current ranked run. The server clock includes all time since issuance, including Settings, the leaderboard and time away. Local WPM still uses active time. A failed or ambiguous finish is not retried automatically.

Submitted ranked words are held in memory for that run and sent to `ranked_finish` for server scoring. The frontend does not save or log those inputs, put them in links, send profile fields to scoring RPCs, or migrate existing local scores or streaks. Supabase Auth persists its own session in origin-specific browser storage. Google and Supabase process sign-in information; review provider privacy, backend retention, RPC logging and consent with the owner before any release.

### Seasons and backups

The year selector includes earlier UTC years only once they have valid ranked scores. There are no preloaded seasons or imports of local results. Ranked runs must finish on their starting UTC date: a December 31 run finished January 1 counts locally only.

Supabase Free does not provide managed daily downloadable backups for this use. Before relying on archives, establish an owner-managed export schedule and test restoration into a separate database. See [Supabase database backups](https://supabase.com/docs/guides/platform/backups).

### Owner-managed staging setup

1. Use a separate, owner-controlled Supabase staging project. Apply the reviewed backend migration in its SQL editor or the owner's migration workflow before enabling the UI. This frontend does not provision the database. Verify the six JSON RPCs: public `ranked_years()` and `ranked_board(p_year)`, authenticated `ranked_me()` and `ranked_join(p_joined)`, and authenticated, opted-in `ranked_start(p_day)` and `ranked_finish(p_run_id,p_words)`. Verify grants, RLS, private source tables, generated aliases, UTC-day validation, run ownership, one-time completion, server scoring, opt-out across prior seasons and inactive-role rejection. Ensure raw word arrays are not retained in application logs. Never expose privileged database access to a browser.
2. In Google Cloud, configure the OAuth consent screen, application identity, required support/privacy information and test users. Keep the app in testing while reviewing consent. Create a **Web application** OAuth client. Register the Supabase provider callback shown in the project's Google provider settings, normally `https://<project-ref>.supabase.co/auth/v1/callback`, as the Google authorized redirect URI. This is different from the game return URL. Configure authorized JavaScript origins for the approved staging origins if required, without paths. Enter the Google client ID and secret only in Supabase Authentication → Providers → Google, then enable that provider. Do not put the Google secret, service-role key, secret API key or database password in `dist/`.
3. In Supabase Authentication → URL Configuration, choose the exact approved staging game directory as Site URL and allowlist the exact HTTPS game directory return URLs, including trailing slashes. Examples for owner review are `https://riverdevprojects.github.io/typerun/` and `https://riverirvine.com/typerun/`. These examples are not instructions to publish to either live site. For private staging use its own exact URL, not a broad wildcard. Local testing may use `http://127.0.0.1:5173/` only when explicitly allowed in the test project. The game derives the callback from `new URL('./', location.href)` without query or fragment. Use a top-level browser tab, not an iframe login. An embedded configured copy links to the top-level game instead. Each origin has its own PKCE verifier and session; sign in separately on each origin using the same Google identity and shared project to see the same server account.
4. Make a disposable copy of `dist/` outside the tracked build. In a temporary directory, run `npm pack @supabase/supabase-js@2.121.0`, verify the package provenance and integrity, then run `tar -xzf supabase-supabase-js-2.121.0.tgz package/dist/umd/supabase.js`. Copy the extracted file to `vendor/supabase.js` inside the staging static root. Preserve the official upstream MIT license for this release alongside it as `vendor/LICENSE`. The pinned UMD file and its `supabase.createClient` global were verified in a browser on a local nested path. Do not commit the tarball or vendor artifacts; ordinary play needs neither npm nor the SDK.
5. Only in that staging copy, set the exported `url` in `ranked-config.js` to the HTTPS project origin `https://<project-ref>.supabase.co` and `anonKey` to the project's **public publishable** `sb_publishable_…` key. The adapter deliberately rejects non-project origins and secret keys; it uses modern publishable keys rather than legacy JWT keys. Serve static files with proper JavaScript MIME types and HTTPS. If a CSP is present, permit the relative scripts and the selected project connection without weakening unrelated site policy. Free-tier projects may pause after inactivity; restore and check the backend before diagnosing a sign-in failure.
6. The app supports the stable `/typerun/` route, including its trailing slash. For owner-controlled DreamHost staging, place the **contents** of the staging copy there, preserving relative paths and `vendor/`. **Do not replace the site index.** Direct hosting requires a trusted origin without unrelated third-party scripts: directories do not isolate browser storage. Otherwise link to the game on a separate origin. No proxy or DNS change is required.

Before any production activation, restrict authentication to the required Google OAuth provider, confirm public consent and privacy information with a working contact, review Free-tier quotas, inactivity and backup limitations, and obtain owner approval. No live account configuration or release approval is assumed.

### Verification before review

Run `node --test` against the blank tracked build. For backend integration, install `npm install --save-exact @electric-sql/pglite@0.6.4` in a throwaway directory. From the repository root, substitute its absolute module path and run:

```sh
PGLITE_MODULE=/absolute/path/to/node_modules/@electric-sql/pglite/dist/index.js node tests/ranked-daily-db.mjs
```

The integration tests use a fresh fixture database, not a live Supabase project.

For a manual staging check, use a private copy with the verified SDK and test project. Check 375px and desktop layouts, keyboard forward/back navigation, Escape and focus restoration, Settings pause, partial words, guest Daily midnight rollover, normal paste rejection and unchanged local metrics. Confirm blank configuration makes no Auth requests. Test signed-out year switching, empty and failed boards, literal rendering of markup-like fake aliases, own-row labeling, Google cancellation and redirect failures, join/leave, account changes, and separate origins. Exercise slow responses while closing the board, changing focus, crossing UTC midnight, resetting or signing out. Verify only explicitly started ranked runs send word arrays, that completion sends one finish request, and that a lost response never claims a confirmed score or retries. Compare paused server WPM with the independent local result. Production Google authentication and final ranking approval are not established by these frontend tests.

## Files and motion

`dist/` is the deployable static root. `engine.js` contains stories, the English 200 list, batch generation, word classification and layout. `game.js` owns input, settings, state transitions, camera, WebAudio beeps and stats. `motion.js` contains joint poses, interpolated gaits, trip/fall/landing/get-up transitions and critically damped travel. Web fonts have local fallbacks; the default game has no application libraries. `ranked.js` is the optional staging adapter and loads the official Supabase browser SDK only for a configured top-level game.

The runner breathes on a 3.8-second cycle with planted feet and relaxed hands. Slow travel produces a short upright walk with continuous ground contact; faster travel blends into longer running strides with bent arms, forward lean and airborne phases. Distance drives the shared step phase. Trips and falls begin from the displayed pose; recovery blends back into locomotion. No shadow or platform covers the letters. Pausing freezes the pose. Reduced motion holds a still idle, omits scattered letters and cuts between baselines instead of sweeping the camera.
