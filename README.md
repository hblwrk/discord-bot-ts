# discord-bot-ts

## Conventions

* This is a TypeScript 6 project using ECMAScript modules with TypeScript's NodeNext module system, an ESNext target, native Node.js TypeScript runtime support, and strict compiler settings <https://www.typescriptlang.org/>.
* Tests run on Vitest with explicit imports, native Vite-powered TypeScript transforms and V8 coverage.
* The project follows a rolling release model <https://en.wikipedia.org/wiki/Rolling_release>.
* The `main` branch contains stable and tested code. Any development is done at feature branches.
* We use `git config pull.rebase false`.
* Mind `.gitignore`.
* Code style follows the surrounding file: two-space indentation, double quotes, and explicit readable control flow.
* Linting uses ESLint flat config with type-aware `typescript-eslint`, `@vitest/eslint-plugin` for tests, and `eslint-plugin-n` for Node.js runtime checks.

## Running

Install Node.js 24 LTS and start the bot like this:

```bash
npm install
node index.ts
```

## Workflow

As a developer, I want to add a new feature or fix a bug. I therefore make sure to fetch the latest code at the `main` branch.

```bash
git checkout main
git pull
```

Now I create a new branch, the naming shows my intention.

```bash
git branch add_command_help
git checkout add_command_help
```

Now I apply my changes and make sure they are working. I may commit and push to the feature branch `add_command_help` and test the change by setting up the bot based on this branch. Every change gets committed and a meaningful commit message is added. I push to a remote branch that matches the name of my local branch.

```bash
git commit -am "Added documentation for the the help command"
git push --set-upstream origin add_command_help
```

Once my change is complete, I start a pull-request to get my changes to the `main` branch and add more details about my change if needed.

* <https://github.com/hblwrk/discord-bot-ts/pull/new/add_command_help>

After the pull-request has been merged, i remove the feature branch and switch back to the `main` branch and pull in the merged changes.

```bash
git checkout main
git pull
```

## CI/CD

The bot is deployed at our server, running as a docker container in Docker Swarm using compose files. Every time the `main` branch gets updated, the GitHub Actions workflows make sure that:

* Software tests and type checks are executed (`npm run test:coverage`, `npm run typecheck`).
* The `Dockerfile` is validated and checked against CIS benchmark rules.
* Security scanning in the main workflow is executed using Checkov.
* Additional security scanning is handled by dedicated CodeQL, njsscan and Semgrep workflows.
* The container image is built, pushed and signed with cosign.
* The server gets notified via webhook with the image digest and commit SHA to deploy.
* The server-side redeploy script verifies that exact image digest and commit binding, then only deploys production after staging reports `/api/v1/ready`.

The `redeploy` job succeeds as soon as the webhook accepts the request. The webhook starts `tools/redeploy.sh` without waiting for it, so a failed signature check, staging gate, or Swarm update leaves the workflow green. To confirm a rollout, compare the image digest that `docker service ps --no-trunc discord-bot-ts_production_bot` reports on the server with the digest of the `build` job.

Rollouts run one at a time. The `redeploy` job only calls the webhook if its commit is the head of `main`, so a run that finishes after a newer merge is skipped, and so is a re-run of an older commit. To roll back, revert the change on `main`. On the server, `redeploy.sh` holds a lock (`flock`) for the whole rollout and gives up after waiting 30 minutes for it. A waiting rollout gives way to a more recent request. The script keeps `.redeploy.lock` and `.redeploy.latest` next to itself, so its directory needs to be writable for the webhook user.

The server runs its own copy of `tools/redeploy.sh`. A change to the script takes effect once that copy is replaced.

The webhook runs as a user-mode `systemd` service for user `mheiland`, all relevant configuration can be found at that user's home directory.

Relevant activities like production deployment are reported to a channel at Discord.

## Runtime environment

On our server, Docker swarm mode needs to be initialized once before being able to use it. This is not required for local development.

```bash
docker swarm init --listen-addr=127.0.0.1:2377
```

Containers are created by multi-stage builds based on "distroless" base-images. Anything which is not required to operate the bot has been removed, for example a shell and system tools. As a result, images are very small, have little attack surface and their file-system is mounted read-only.

## Secrets

Values like the bots `token`, `guild_ID` and `client_ID` are considered secrets and specific to each user running the bot. When using Docker, those need to be specified prior to running `docker-compose`. Mind that there is a specific set of values for both production and staging environments, identified by the corresponding prefix. Runtime secret resolution is environment-scoped: mount exactly one of `production_environment` or `staging_environment`, and the bot will only read secrets from that active prefix. Mounting both prefixes or omitting the environment secret is treated as a startup error.

```bash
echo -n "hunter0" | docker secret create production_environment -
echo -n "hunter1" | docker secret create production_discord_token -
echo -n "hunter2" | docker secret create production_discord_client_ID -
echo -n "hunter3" | docker secret create production_discord_guild_ID -
echo -n "hunter4" | docker secret create production_dracoon_password -
echo -n "hunter5" | docker secret create production_hblwrk_channel_NYSEAnnouncement_ID -
echo -n "hunter6" | docker secret create production_hblwrk_gainslosses_thread_ID -
echo -n "hunter7" | docker secret create production_hblwrk_channel_MNCAnnouncement_ID -
echo -n "hunter8" | docker secret create production_hblwrk_channel_OtherAnnouncement_ID -
echo -n "hunter9" | docker secret create production_hblwrk_trading_calendar_thread_ID -
echo -n "hunter10" | docker secret create production_discord_btcusd_token -
echo -n "hunter11" | docker secret create production_discord_btcusd_client_ID -
echo -n "hunter12" | docker secret create production_gemini_api_key -
echo -n "120" | docker secret create production_gemini_calls_per_minute -
echo -n "5000" | docker secret create production_gemini_calls_per_day -
...
```

Check the `config.json` example below for a reference set of configuration parameters. Keep it in sync with key references in `assets/*.yaml` and secrets in `tools/docker-compose-production.yml`.

The `/delta` command reads `tastytrade_client_secret` and `tastytrade_refresh_token` only when the command is used. Deployments without these secrets start normally and return a not-configured response for `/delta`.

By defining a set of secrets per developer, multiple bots can be run at the same time based off different code streams. When running outside of Docker, the code looks for `config.json` and expects the following syntax. Mind that all values which are not set in this example require some sort of password or Discord bot- or server-specific ID.

`loglevel` is optional and defaults to `info`. Supported values are `error`, `warn`, `info`, `http`, `verbose`, `debug` and `silly`.  
In Docker-based deployments without `config.json`, you can override this with the `LOGLEVEL` environment variable.
The health-check server port can be overridden via the `HEALTHCHECK_PORT` environment variable and defaults to `11312`.

```json
{
  "environment": "staging",
  "loglevel": "info",
  "discord_token": "",
  "discord_client_ID": "",
  "discord_guild_ID": "",
  "discord_btcusd_token": "",
  "discord_btcusd_client_ID": "",
  "discord_ethusd_token": "",
  "discord_ethusd_client_ID": "",
  "discord_solusd_token": "",
  "discord_solusd_client_ID": "",
  "discord_es_token": "",
  "discord_es_client_ID": "",
  "discord_nq_token": "",
  "discord_nq_client_ID": "",
  "discord_rty_token": "",
  "discord_rty_client_ID": "",
  "discord_vix_token": "",
  "discord_vix_client_ID": "",
  "discord_dax_token": "",
  "discord_dax_client_ID": "",
  "discord_cl_token": "",
  "discord_cl_client_ID": "",
  "discord_xau_token": "",
  "discord_xau_client_ID": "",
  "discord_eurusd_token": "",
  "discord_eurusd_client_ID": "",
  "discord_2y_token": "",
  "discord_2y_client_ID": "",
  "discord_10y_token": "",
  "discord_10y_client_ID": "",
  "discord_30y_token": "",
  "discord_30y_client_ID": "",
  "tastytrade_client_secret": "",
  "tastytrade_refresh_token": "",
  "ai_provider": "gemini",
  "gemini_api_key": "",
  "gemini_model": "gemini-2.5-flash-lite",
  "gemini_calls_per_minute": "9",
  "gemini_calls_per_day": "18",
  "openai_api_key": "",
  "openai_model": "gpt-5.4-mini",
  "openai_routine_model": "gpt-6-luna",
  "openai_document_model": "gpt-6-luna",
  "openai_calls_per_minute": "20",
  "openai_calls_per_day": "200",
  "dracoon_password": "",
  "hblwrk_channel_NYSEAnnouncement_ID": "",
  "hblwrk_gainslosses_thread_ID": "",
  "hblwrk_channel_MNCAnnouncement_ID": "",
  "hblwrk_channel_OtherAnnouncement_ID": "",
  "hblwrk_trading_calendar_thread_ID": "",
  "hblwrk_channel_logging_ID": "",
  "hblwrk_channel_clownboard_ID": "",
  "hblwrk_role_assignment_channel_ID": "",
  "hblwrk_role_assignment_broker_message_ID": "",
  "hblwrk_role_assignment_special_message_ID": "",
  "hblwrk_role_broker_yes_ID": "",
  "hblwrk_role_broker_tastyworks_ID": "",
  "hblwrk_role_broker_ibkr_ID": "",
  "hblwrk_role_broker_traderepublic_ID": "",
  "hblwrk_role_broker_smartbroker_ID": "",
  "hblwrk_role_broker_scalablecapital_ID": "",
  "hblwrk_role_broker_etoro_ID": "",
  "hblwrk_role_broker_hausbank_ID": "",
  "hblwrk_role_broker_comdirect_ID": "",
  "hblwrk_role_broker_degiro_ID": "",
  "hblwrk_role_broker_flatex_ID": "",
  "hblwrk_role_broker_onvista_ID": "",
  "hblwrk_role_broker_schwab_ID": "",
  "hblwrk_role_broker_none_ID": "",
  "hblwrk_role_broker_other_ID": "",
  "hblwrk_role_special_etf_ID": "",
  "hblwrk_role_special_1euroladen_ID": "",
  "hblwrk_role_special_commodities-fx-bonds_ID": "",
  "hblwrk_role_special_crypto_ID": "",
  "hblwrk_role_special_steuerkanzlei_ID": "",
  "hblwrk_role_special_business-karriere_ID": "",
  "hblwrk_role_special_content-creator-squad_ID": "",
  "hblwrk_role_special_nsfw_ID": "",
  "hblwrk_role_special_alerts_ID": "",
  "hblwrk_role_special_nftping_ID": "",
  "hblwrk_role_special_stageping_ID": "",
  "hblwrk_role_special_realestate_ID": "",
  "hblwrk_role_muted_ID": ""
}
```

## Twitter/X sanity badges

Human-authored Twitter/X status links with concrete public news, financial, research, or statistical claims receive compact sanity badge text alongside the bot's FxTwitter link response when post metadata is available. The bot sends the converted link before starting metadata extraction or AI checks, then shows a neutral checking indicator when an eligible review starts. A factual citation and combined trust verdict update the badge as checks finish. Slow assessments do not delay link conversion, and failed badge edits retain the converted message. Badge edits change only message content, leave native image/video embeds untouched, keep mentions disabled, and preserve poster credit and reply context. Link-only messages are reposted with poster credit and reply context; messages with surrounding text receive a reply. Bot messages, webhooks, and links wrapped in Discord's `<...>` embed-suppression brackets are ignored. Profile and other non-status links retain link rewriting without an assessment.

Short promotional teasers without an apparent factual assertion receive no badge and use no AI calls. For other posts, a bounded AI classification reads the post and quoted text before the checking indicator or web research. It admits specific public events and announcements, financial updates, and concrete study, survey, report, or statistical findings, including findings without a linked source. Puns, memes, personal anecdotes, casual chat, opinions, predictions, vague claims, and bare links receive no verification status. Images, videos, links, and Community Notes alone do not establish eligibility; their contents are not inspected by this gate. An unavailable classification leaves the link preview unchanged and permits a later paste to retry. A narrow local stock-price claim parser can admit a concrete financial update without AI classification.

Existing HTTPS post links on FxTwitter, FixupX, Twittpr, Xfixup, VxTwitter and FixVX use the same single-message flow for link-only pastes: the bot reposts the links with poster credit and reply context, then edits that message to append assessment indicators. Proxy hosts, modifiers and query parameters are preserved. Mixed raw/proxy link-only pastes produce one replacement in paste order, with repeated post IDs deduplicated. If deletion fails, the bot retains the original and uses the reply flow. Supported variants include FxEmbed’s `d.`, `dl.`, `t.`, `i.`, `g.`, `m.` and `o.` modifiers and VxTwitter’s `c.` image-combination modifier. Proxy pastes with surrounding text retain their original message and previews and receive a compact assessment reply identifying each assessed post with a preview-suppressed source link when available. Mixed raw/proxy messages with surrounding text retain their original embeds because Discord suppression applies to the whole message. Converted links and existing proxy links share the four-link assessment limit; a proxy post also included among assessed converted links receives one assessment. Repeated proxy post IDs are deduplicated. Metadata uses the fixed FxTwitter API endpoint regardless of the pasted proxy host. The supported hosts follow the [FxEmbed domain/modifier documentation](https://docs.fxembed.com/deployment/configuration/), [FxEmbed aliases](https://docs.fxembed.com/guide/faq/) and [VxTwitter documentation](https://github.com/dylanpdx/BetterTwitFix/blob/main/readme.md).

The `wording spice` percentage is a heuristic index from 10 to 95. The status is green when wording spice is below 30, the AI web check supports the claim, any eligible price check has finished without a discrepancy, source research has finished without documented concerns, and secondary posting-account cautions do not accumulate. A known linked-source concern blocks green regardless of the poster's reputation. Missing reputation evidence is neutral; it does not establish credibility. Red requires an AI factual contradiction with article citations from two independent accepted publishers in the provider's search metadata; source or poster reputation cannot override that contradiction. A contradiction with only one accepted publisher stays yellow. Wording cautions and suggestive interpretations stay yellow without direct factual contradiction evidence. Bot-posted links show the green, yellow or red indicator, a short status label and one generic, preview-suppressed factual source link on the same line as each URL. A matching issuer disclosure instead shows neutral organization-statement attribution and a source link. A finance report backed by one accepted public article but no matched issuer disclosure shows neutral report attribution; it does not claim independent verification. For a proxy post with surrounding text, the bot replies with one Discord subtext line; multiple posts in a reply use link numbers. The wording score, source cautions and Community Note text stay out of the message. Cited factual contradictions include a brief explanation when it fits; the rating and source take priority at the message limit. The AI explanation is one sentence of at most 80 characters and retains essential qualifications. The prompt asks for no publisher names, and responses naming recognised outlets are rejected. Community Notes remain context for the assessment but do not add message text. When the AI provider is available, every eligible post receives an asynchronous AI web cross-check regardless of wording score, including posts with a Community Note. Local wording scoring, the factual web check and separate source research start after eligibility is established when the AI provider is available. Company announcements and concrete finance reports also start an issuer-source search, regardless of whether a company account or a third party posted them. The source search examines a linked source, including one in a quoted post, or the posting account when no external source link is available. The badge shows a neutral checking indicator while the factual check is pending. A usable factual citation appears when found; a pending source check can hold the verdict at yellow unless the red criterion is met. Later results update the badge only when its visible status or citation changes. Each web search consumes a call from the configured provider quota. Credible and concerning source verdicts require an independent URL present in provider search metadata; missing or inconclusive evidence stays unverified and remains neutral to the rating. The cached assessment includes the source verdict and its evidence when available; the visible source link comes from the factual cross-check or issuer attribution. English wording rules cover concealment claims, speculation hooks, pressure to re-share, us-versus-them language, repeated punctuation, and substantial ALL-CAPS prose. Capitalization alone stays below yellow and does not amplify a single posting-account caution. Thread emojis add weight only alongside sensational wording. Wording scoring excludes links and account properties. When there is no linked source to research, an account under 30 days old or with fewer than 100 followers adds a secondary caution. Two such cautions, or one alongside mildly concerning wording, make the combined status yellow. These signals do not establish propaganda intent, bot-farm activity, or falsehood. Quoted-post text is retained as context and excluded from wording scoring. Profile links to recognised news/fact-check domains are context, not identity verification or an author reputation verdict.

Posts with one US equity ticker and a concrete debut-decline or new 52-week-low claim receive a separate deterministic Yahoo Finance chart check. It uses the FxTwitter post timestamp and the ticker symbol to compare the first trading open with a completed daily close, or sufficient cash-session minute history ending with a complete bar, and checks the 52-week low against preceding bars. An IPO-price comparison is excluded because the offering price differs from the first trading open. Missing sessions, stale or incomplete history, splits, mismatched symbols or companies, and unsupported dates yield no price verdict. A matching quote alone keeps the overall indicator yellow because causes, relationships, lockup terms, and share counts need separate evidence. A clear price discrepancy blocks green and cites the chart but does not alone produce red. This check uses no AI calls; its result can update the existing indicator while the other reviews are pending.

Eligible posts receive a semantic web cross-check through the configured AI provider and its shared call limits. A one-sentence AI reality check is accepted only with an HTTPS article URL from the explicit news/fact-check domain policy in `modules/twitter-sanity-check.ts` that also appears in the provider's search citation metadata. That policy includes several public financial news sites; it does not query licensed terminal or private feed APIs. Missing coverage by a particular publisher is not a contradiction. The indicator links the cited source without naming the publisher in the message. OpenAI requests include `web_search_call.action.sources`; provenance combines inline URL citations with URL sources from completed web-search actions, as described in the [OpenAI web-search documentation](https://developers.openai.com/api/docs/guides/tools-web-search). Model-written article URLs must match this provider metadata and the article-domain policy. Eligible company announcements and finance reports search organization newsrooms, investor-relations pages, SEC EDGAR exhibits, and issuer-distributed EQS or Euronext company announcements. A neutral statement attribution requires a searched primary URL, a fetched page containing the model's quoted passage and the post's numeric details, an organization named in the post or matching its account handle (or an explicit issuer-symbol pairing on the fetched page for a ticker-only post), calm wording, and no independent contradiction or linked-source concern. Recognised public news links in the post do not block issuer attribution; unrecognised external links do. Company accounts, apparent company insiders and third-party finance posters follow the same evidence rules. A matched primary page attributes the claim to its issuer; it does not verify the posting account's identity or independently verify the issuer's assertions. An unmatched issuer search with only one accepted reporting source stays neutral rather than green. A single issuer retry runs about 45 seconds after assessment starts when no issuer source is found and factual evidence is absent or limited to one supporting article. It edits the existing indicator only if it changes the visible result, then stops; later pastes can initiate a fresh assessment after an inconclusive review. Disabled providers and missing credentials leave non-price posts without an indicator; the concrete stock-price parser can still run its deterministic check. Exhausted quotas and provider cooldowns leave a post without an indicator if classification fails. An inconclusive or failed AI cross-check after eligibility succeeds leaves the indicator yellow without a factual source link; a later paste retries that check. Converted links and native previews retain their normal delivery without an error message. Provider availability checks do not reserve or consume calls. Gemini search requests carry the JSON schema in the prompt because Gemini 2.5 does not combine native structured output with search; returned JSON still passes the application validation gates. Gemini citations available only as opaque search redirect URLs fail the article-domain gate. Media metadata describes the presence of photos/videos; their contents and authenticity are unverified. Engagement totals do not establish botnet patterns.

Available Community Notes provide context for the AI web cross-check. When the complete note field fits alongside the factual-review state and source-credibility field, the assessment retains a bounded excerpt, one available note citation and the original X post, while the wording score stays independent of the note and AI verdict. The factual-review state and source-credibility field have priority over optional note and context fields. FxTwitter exposes the post's Community Note subtitle and URL facets; its response does not include the note ID or rating history. The internal note field attributes the note to FxTwitter and states that its rating status and cited evidence are unverified. Notes on quoted posts are excluded. Missing or malformed notes use the standard assessment path when review is available; absence of a note does not verify a claim. The visible factual citation is linked without fetching it. Up to four badges share Discord's 2,000-character message-content budget with the converted links and poster credit. Indicators that do not fit are omitted without changing the converted links. Citation links suppress extra previews. Notes use the same ten-minute cache as the assessment.

Metadata comes from FxTwitter's [status API](https://github.com/FxEmbed/FxEmbed/blob/main/docs/specs/fxtwitter-openapi.json). Requests use a five-second timeout, a 512 KB response limit, and no redirects; embedded external links are extracted without fetching them. Web cross-check requests use a sixty-second timeout and run after link delivery. The service assesses at most four links per message, permits four concurrent assessments, coalesces repeated post IDs, and caches up to 100 successful results for ten minutes in memory. Failed metadata extraction silently omits the badge. Failed metadata requests and inconclusive factual checks are removed from the cache after the optional short issuer retry, so a later paste can reassess. Expected review failures use debug diagnostics with static rejection reasons, without provider bodies or post text. The feature needs no additional secret or runtime filesystem writes.

When the posting account is the selected credibility target, fewer than 100 followers or an account age under 30 days caps a credible source result at unverified and keeps the combined badge yellow. The internal assessment records each account caution alongside any independent evidence. These metadata signals do not claim that the account or its post is false. Linked-publication credibility uses independent evidence about the publication and is not reduced by the posting account's follower count or age. Missing or malformed account metadata does not create a caution.

## Instagram links

Instagram post, reel and IGTV links are rewritten to [Kirkstagram](https://kirkstagram.com), which serves Discord the post title and media that instagram.com withholds from link previews. The feature makes no metadata requests or AI calls and needs no secret or configuration. Link-only messages are reposted with poster credit and reply context; messages with surrounding text receive a reply with the converted links. Bot messages, webhooks, and links wrapped in Discord's `<...>` embed-suppression brackets are ignored. Spoilered links stay spoilered, and repeated posts are deduplicated by shortcode and carousel position.

Converted links are rebuilt from the post type and shortcode alone, as `https://kirkstagram.com/{p|reel|tv}/{shortcode}/`. Every query parameter is removed, including the `igsh`/`igshid` share IDs that tie a link to the account that shared it and `utm_*` campaign tags, except a valid `img_index` carousel position from 1 to 20. Fragments and `/<username>/` path prefixes are dropped, and `/reels/` becomes `/reel/`. Links on `instagram.com`, `www.instagram.com`, `m.instagram.com` and `instagr.am` are recognised; URLs with credentials or a port are left unchanged. Profiles, stories, `/share/` links and other pages are not rewritten: a share link's token identifies the sharing account rather than the post, and resolving it would require loading Instagram.

Existing `kirkstagram.com` and `kkinstagram.com` links keep their host and path; other proxy hosts are not recognised. A link-only paste containing them is reposted only when cleaning changes a link, for example by removing tracking parameters. With surrounding text they are left as posted. When raw Instagram links accompany proxy links, the original message keeps its previews because Discord suppression applies to the whole message; otherwise the bot suppresses the original message's previews, waiting up to 15 seconds for Discord to attach them. Deleting a link-only original also removes its tracking parameters from the channel. Messages with surrounding text keep their original text, including any tracking parameters. If deletion fails, the original stays in place and the bot replies instead.

## Reddit links

Reddit post and comment links are rewritten to [vxReddit](https://github.com/dylanpdx/vxReddit), which serves Discord the title, images, galleries and videos with sound that reddit.com withholds from link previews. Posting, poster credit, reply context, spoilers, `<...>` brackets, preview suppression and failed deletions work as for Instagram links. Repeated links are deduplicated by post and comment. The feature makes no AI calls and needs no secret or configuration.

Converted links are rebuilt from the path alone, as `https://vxreddit.com[/<r|u|user>/<name>]/comments/<post>[/<slug>[/<comment>]]/`. Every query parameter is removed, including the `share_id` that ties a link to the account that shared it, `utm_*` campaign tags and `context`, as are fragments. `redd.it/<post>` short links and `/gallery/<post>` links become `https://vxreddit.com/comments/<post>/`. Links on `reddit.com` and its `www`, `old`, `new`, `np`, `m`, `sh`, `amp` and `i` subdomains and on `redd.it` are recognised; URLs with credentials or a port are left unchanged. Subreddits, profiles, wiki pages and media links on `i.redd.it`, `v.redd.it` and `preview.redd.it` are not rewritten.

Share links from the Reddit app, `/r/<subreddit>/s/<token>`, carry a token that identifies the sharing account. The bot sends one `HEAD` request per share link to `https://www.reddit.com`, reads the redirect target without following it, and rewrites the link to the post it points at, dropping the token and the `share_id` the redirect adds. At most three share links are resolved per message, with a 5-second timeout. A share link that does not resolve to a post is left unchanged, and the message then counts as having surrounding text, so it is never deleted.

Existing `vxreddit.com` links keep their host and path and are reposted, like Instagram proxy links, only when cleaning changes them, except that vxReddit share links are resolved like Reddit ones and `/gallery/` links, which vxReddit does not serve, become `/comments/` links. Other proxy hosts are not recognised.

## Assets

Larger files, for example images, are stored at an external cloud service, Dracoon. They are requested by the bot and uploaded as attachment to Discord. This avoids high bandwidth cost for us as well as messing up our repository with binary files. Access to such assets requires to know the asset ID and a password. A reference and metadata for each asset is stored at `assets/`. Discord limits uploads to 8MB.

If DRACOON downloads fail during startup, the bot keeps those assets marked as temporarily unavailable, logs the failures at `WARN`, and retries failed downloads in the background with capped exponential backoff (starting at 60 seconds, max 30 minutes) until recovery.

### Reminder assets

Calendar announcements and calendar reminder alerts post to `hblwrk_trading_calendar_thread_ID` when that thread is configured, and fall back to `hblwrk_channel_OtherAnnouncement_ID` when it is unavailable. Earnings reminders and earnings result announcements post into `hblwrk_channel_OtherAnnouncement_ID`. Scheduled daily and weekly earnings posts send Earnings Whispers most-anticipated tickers in a dedicated message and exclude those tickers from the regular earnings message. Earnings result announcements are sent after a matching SEC EDGAR filing appears. The result watcher includes companies with at least `$100B` market cap and companies on the matching Earnings Whispers weekly X post when that source is available; the daily earnings schedule still places those promoted tickers on their reporting day. Result announcements include an optional three-sentence AI summary and an `Outlook` block when the filing has an explicit outlook or guidance section. Earnings metrics enter as accession-scoped XBRL and filing-HTML candidates with provenance, period, and basis metadata; HTML candidates also carry exact filing evidence. The bot reconciles those candidates before formatting, omits unresolved conflicts, and lets AI select only an existing verified candidate when filing sources disagree. AI candidate selections require an exact filing quotation whose parsed metric basis, currency, signed value and table scale support the candidate; unsupported selections are omitted. Provider estimates are attached only when the provider's paired actual matches the filing metric, so GAAP EPS, adjusted EPS, and AFFO per share are not compared across bases. Earnings summaries and suspicious-post checks run through the AI provider boundary; `ai_provider` defaults to `gemini`, which runs when `gemini_api_key` is configured. Set `ai_provider=none` (aliases `off` and `disabled`) to disable AI calls across all provider-backed features even when API keys are present. Summary sentences require exact filing snippets and deterministic numeric support before posting; title fragments, Unicode bullets and unfinished guidance lead-ins are omitted from generated prose and extractive fallbacks. Suspicious earnings posts require grounded approval with only low-severity verification notes for every flagged metric; approvals containing substantive or ungrounded issues are rejected. The quoted evidence must independently support each flagged metric’s signed value, currency and scale; doubled whitespace escapes are accepted only when the resulting quotation matches the filing. Earnings summaries use bounded opening excerpts plus guidance/outlook windows from the SEC release. MNC announcements use the same optional AI provider access to add a one-minute Discord Markdown summary above the PDF attachment. NYSE pre-market warmups use the same provider boundary to turn the verified regular-session open and fresh `ES`, `NQ`, `RTY`, and `VIX` market-data bot snapshots into a short German Discord message, with deterministic fallback copy when AI output is unavailable or fails validation. NYSE close announcements ground `ES`, `NQ`, `RTY`, and `VIX` facts in the same market-data bot snapshots, fall back to the configured Investing.com market-data pids and Yahoo Finance daily bars when snapshots are unavailable, use optional provider web-search grounding for context, and match the day to the opening sentiment poll; if the bot restarts during the session, it recovers the poll from recent channel history when possible. The provider boundary also supports `ai_provider=openai` with `openai_api_key` and defaults `openai_model` to `gpt-5.4-mini` for factual reviews and researched recaps. PDF newsletters and earnings summaries use `openai_document_model` (default `gpt-6-luna`) with explicit `reasoning.effort=medium`; document overrides must support that reasoning setting. Earnings summary requests have a 30-second deadline and PDF summaries have a 60-second deadline per attempt. Incomplete or failed OpenAI responses are discarded even if they include JSON text. Calendar source summaries and pre-market warmups use `openai_routine_model` (default `gpt-6-luna`) with `reasoning.effort=none`; routine overrides must support that reasoning setting. Research retains `openai_model` even when another profile is requested; attached documents cannot use the routine route. All three model routes share the OpenAI call caps. Gemini local call caps default to `9` per minute and `18` per day through `gemini_calls_per_minute` and `gemini_calls_per_day`; OpenAI local call caps default to `20` per minute and `200` per day through `openai_calls_per_minute` and `openai_calls_per_day`. Deployments with a higher Gemini quota set `production_gemini_calls_per_minute` and `production_gemini_calls_per_day` to raise those local caps. Calendar and earnings reminders ping the `alerts` special role, which is self-assignable from the roles channel via the `🛎️` bellhop bell reaction on the special roles message.

Calendar reminder assets are matched against the current day and sent at `08:30 Europe/Berlin`, immediately after the general daily calendar post. If multiple matching calendar items share the same release minute, the bot bundles them into a single reminder ping:

```yaml
---
- name: us-cpi-1h
  eventNameSubstrings:
    - "consumer price index"
    - "cpi"
  countryFlags:
    - "🇺🇸"
  roleIdReference: "hblwrk_role_special_alerts_ID"
```

Calendar result follow-ups reconcile at startup and every 30 minutes from `08:00` through `23:30 Europe/Berlin` on weekdays. The reconciliation reloads configured reminder events from the previous 24 hours, reconstructs release polling after a restart, follows provider event IDs when release times change, and recovers results published while the bot is offline. Aggressive polling continues for 15 minutes after each scheduled release; periodic reconciliation handles later provider updates within the recovery window. Recent bot-authored Discord messages act as the delivery record, so restarts suppress duplicate updates without a database or writable filesystem. If message history is unavailable, the bot favours delivering a validated result and logs the degraded duplicate protection.

Earnings reminders use same-day ticker heads-ups at `08:00 Europe/Berlin` on weekdays:

```yaml
---
- name: sp500-top20-earnings
  tickerSymbols:
    - "NVDA"
    - "AAPL"
    - "MSFT"
  roleIdReference: "hblwrk_role_special_alerts_ID"
```

Example Discord output:

```text
@alerts Heute wichtig: `14:30` 🇺🇸 Consumer Price Index (CPI)
@alerts Heute Earnings: `AAPL` (nach Handelsschluss)
@alerts Heute Earnings: `NVDA`, `MSFT` (nach Handelsschluss)
**Apple Inc. (`AAPL`)** - Q1 2026 - [8-K](https://www.sec.gov/Archives/edgar/data/320193/000032019326000005/a8-kex991q1202612272025.htm)
📊 **Results**
- **EPS:** `$2.84` vs est. `$2.67` (🟢 beat)
- **Revenue:** `$143.8B` vs est. `$138.25B` (🟢 beat)
- **Net income:** `$42.1B`

📝 Apple reported Q1 2026 results ahead of expectations, with EPS of `$2.84` and revenue of `$143.8B` both beating consensus. Revenue strength supported net income of `$42.1B` for the quarter. The company did not provide a quantified outlook.

```

## Market data

Real-time market-data is pulled in through websocket connections and distributed via Discord bot nickname and presence information. Those bots can be joined to the server separately and their runtime information is managed as an asset. They require no oAuth2 scopes other than "bot". Crypto market-data assets with a `tastytradeStreamerSymbol` use tastytrade quote streaming first and fall back to the existing Investing.com stream with capped exponential retry backoff; crypto assets without that field use Investing.com only. For tastytrade crypto assets, configure the visible crypto symbol such as `BTC/USD`; the runtime resolves it to the tastytrade streamer symbol before subscribing.

Each market-data asset sets `marketHours` to one of these profiles, all in US/Eastern unless noted; an unset or unsupported value uses `us_futures`. Outside its hours a bot shows `Market closed.` with an idle status and a ⬛ trend marker.

| Profile | Open |
| --- | --- |
| `crypto` | Always |
| `eu_cash` | Weekdays 09:00–17:30 Europe/Berlin |
| `forex` | Sunday 17:00 to Friday 17:00 |
| `us_23x5` | Sunday 21:00 to Friday 20:00, paused 20:00–21:00 on weekdays (exchange session; holidays not modelled) |
| `us_cash` | Trading days from 09:30 until 15 minutes after the regular close, including early closes |
| `us_futures` | Sunday 18:00 to Friday 17:00, paused 17:00–18:00 on weekdays |

### NYSE session announcements

The NYSE announcement channel follows the US equity trading day on the 23x5 schedule, with the regular session (RTH, 09:30–16:00 US/Eastern) as its daily core. All times are US/Eastern:

- `04:00` on weekdays: a morning notice on market holidays and early-close days only, stating the early close in Europe/Berlin time.
- `09:15` on trading days: the AI pre-market warmup.
- `09:30`: the open announcement with the opening sentiment poll, which ends at `14:00` (`11:00` on early-close days).
- `16:00` (`13:00` on early-close days): the close announcement, followed ten minutes later by the market close recap.
- `20:00` on trading days: a short pause notice when trading resumes at `21:00`, or a close notice naming the next session open before a weekend or holiday. It is silent on early-close days, whose overnight cutoff the exchanges do not publish.
- `21:00` from Sunday to Thursday: an open notice when the next day is a trading day, naming the trade date the overnight session counts toward.

The `/delta` command uses tastytrade OAuth read access for option chains and live quote-streamer snapshots. It selects the first expiration on or after the requested DTE and returns the current underlying quote plus the call and put strikes around the requested absolute delta, including bid, mid, ask, size and IV. Option command headers mark the underlying quote as `market closed` outside US cash-market hours. Broker-backed option-data lookups are serialized, spaced by 10 seconds, and protected by a bounded queue.

## Service lifecycle

The bots lifecycle is managed using the `tools/docker-compose-production.yml` file provided at this repository. It contains useful security settings, resource limits and injects secrets. The service is then deployed using Docker Swarm.

```bash
DISCORD_BOT_IMAGE="ghcr.io/hblwrk/discord-bot-ts@sha256:<digest>" \
docker stack deploy --with-registry-auth --prune --compose-file tools/docker-compose-production.yml discord-bot-ts_production
docker stack rm discord-bot-ts_production
```

## Monitoring

Our containers are designed to be minimal and include an in-container health-check in the `Dockerfile`, probing `/api/v1/health` for liveness. The bot exposes a simple HTTP server at the port configured by `HEALTHCHECK_PORT` (`11312/tcp` by default) with:

* `/api/v1/health`: liveness endpoint (returns `HTTP 200` when process is running).
* `/api/v1/ready`: readiness endpoint (returns `HTTP 200` only after Discord login, handler setup and successful remote warmup, otherwise `HTTP 503`).
* `/api/v1/startup`: startup diagnostics.

The redeploy automation waits for `/api/v1/ready` before production rollout. Service availability monitoring is provided by HetrixTools <https://hetrixtools.com/report/uptime/7162c65d5357013beb43868c30e86e6a/>.

Unavailability will be reported to a channel at Discord.

## Discord Developer settings

### Create a bot

In order to create a bot, a Discord Application needs to be created at <https://discord.com/developers/>. Select "New Application", give it a brief identifier, and fetch the "Application ID" value from the following page. This is used at the bot configuration to authenticate at Discord.

Select Settings -> Bot, select "Add bot" and give the bot a proper name, image etc. Also disable "Public Bot". Click "Reveal Token" to show the bots' authentication token. This is used at the bots' configuration to authenticate at Discord.

Permissions of the bot are granted using OAuth2 scopes. Select Settings -> OAuth2 and enable at least the following OAuth2 scopes:

* bot
* application.commands

Also make sure the bot has sufficient "bot" permissions (534992256064) before inviting:

General

* View Channels
* Manage Roles

Text

* Send Messages
* Public Threads
* Private Threads
* Send Messages in Threads
* Send TTS Messages
* Manage Messages
* Manage Threads
* Embed Links
* Attach Files
* Read Message History
* Use External Emojis
* Use External Stickers
* Add Reactions
* Use Slash Commands

Open the generated URL starting with <https://discord.com/api/oauth2/authorize?client_id=...> to invite your bot to a specific server.

At the Discord client go to "Server Settings" and add the bot to a role. Move that role to the top of the list to make sure the bot can assign and remove roles of members which have roles that are visually "below" the bots role.

To get a server's Guild ID, enable Developer Mode at the Discord Client at User Settings -> App Settings -> Advanced. Then exit the settings menu and right-click the server name and click "Copy ID". This is used at the bot configuration to define which server to connect to.

You will need the Application ID, the Bot Token and the Guild ID to authenticate and use your bot.

### Interact with the bot

Once the bot has joined your server make sure to use a dedicated channel for development. If multiple bots of the same kind are present at a single channel, they may all respond to commands. You can invite your bot to your dedicated channel by using channel permissions.
