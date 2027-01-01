import {spawn, spawnSync} from "node:child_process";
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";

const commitSha = "c".repeat(40);
const firstDigest = `sha256:${"1".repeat(64)}`;
const secondDigest = `sha256:${"2".repeat(64)}`;
const thirdDigest = `sha256:${"3".repeat(64)}`;
const unsignedDigest = `sha256:${"f".repeat(64)}`;

// Models one Swarm host. A staging deploy blocks while "hold-<digest>" exists,
// and fails while resources of a removed staging stack are still present.
const dockerStub = `#!/bin/bash
state="$REDEPLOY_TEST_STATE"
last="\${!#}"
stack_of() { local name="$1"; name="\${name#cid_}"; echo "\${name%_bot}"; }
case "$1 $2" in
  "stack deploy")
    while [ "$#" -gt 1 ]; do
      if [ "$1" = "--compose-file" ]; then compose_file="$2"; fi
      shift
    done
    image="$(sed -n 's/^ *image: *//p' "$compose_file")"
    echo "deploy $last \${image#*@}" >>"$state/events"
    if [ "$last" = "discord-bot-ts_staging" ]; then
      if [ -s "$state/teardown" ]; then echo "staging network is being removed" >&2; exit 1; fi
      while [ -e "$state/hold-\${image#*@}" ]; do /bin/sleep 0.02; done
    fi
    echo "$image" >"$state/$last.image"
    ;;
  "stack rm")
    echo "rm $last" >>"$state/events"
    rm -f "$state/$last.image"
    printf 'xx' >"$state/teardown"
    ;;
  "service inspect")
    image_file="$state/$(stack_of "$last").image"
    [ -e "$image_file" ] || exit 1
    case "$*" in
      *ContainerSpec.Image*) cat "$image_file" ;;
      *UpdateStatus*) echo "completed" ;;
      *Replicas*) echo "1" ;;
    esac
    ;;
  "service ps") echo "$(cat "$state/$(stack_of "$last").image")|Running 1 second ago|" ;;
  "ps -q")
    case "$*" in
      *stack.namespace*)
        if [ -s "$state/teardown" ]; then
          echo "leftover"
          remaining="$(cat "$state/teardown")"
          printf '%s' "\${remaining#x}" >"$state/teardown"
        fi
        ;;
      *service.name=*) name="$*"; name="\${name#*service.name=}"; echo "cid_\${name%% *}" ;;
    esac
    ;;
  "inspect --format") cat "$state/$(stack_of "$last").image" ;;
esac
`;

const cosignStub = `#!/bin/bash
case "\${!#}" in *@${unsignedDigest}) echo "no matching signatures"; exit 1 ;; esac
`;

// Linux provides flock(1). Elsewhere, Perl takes the same lock on descriptor 9.
const flockStub = `#!/bin/bash
exec perl -e 'use Fcntl ":flock"; open(my $lock, ">&=9") or die; $SIG{ALRM} = sub { exit 1 }; alarm($ARGV[0]); flock($lock, LOCK_EX) or die;' "$2"
`;

type Rollout = {
  exitCode: number | null;
  output: string;
};

describe("redeploy.sh", () => {
  let directory: string;
  let stubDirectory: string;
  let stateDirectory: string;

  const writeExecutable = (file: string, content: string): void => {
    writeFileSync(file, content);
    chmodSync(file, 0o755);
  };

  const installScript = (lockTimeoutSeconds = 1800): void => {
    const source = readFileSync(path.join(import.meta.dirname, "redeploy.sh"), "utf8");
    expect(source).toContain("/usr/bin/cosign");
    expect(source).toContain("lock_timeout_seconds=1800");
    writeExecutable(
      path.join(directory, "redeploy.sh"),
      source
        .replaceAll("/usr/bin/cosign", path.join(stubDirectory, "cosign"))
        .replace("lock_timeout_seconds=1800", `lock_timeout_seconds=${lockTimeoutSeconds}`),
    );
  };

  const redeploy = async (digest: string): Promise<Rollout> => new Promise((resolve, reject) => {
    const child = spawn("/bin/bash", [path.join(directory, "redeploy.sh"), digest, commitSha], {
      cwd: directory,
      env: {
        ...process.env,
        PATH: `${stubDirectory}:${process.env["PATH"] ?? ""}`,
        REDEPLOY_TEST_STATE: stateDirectory,
      },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", exitCode => {
      resolve({exitCode, output});
    });
  });

  const hold = (digest: string): void => {
    writeFileSync(path.join(stateDirectory, `hold-${digest}`), "");
  };

  const release = (digest: string): void => {
    rmSync(path.join(stateDirectory, `hold-${digest}`));
  };

  const events = (): string[] => {
    const file = path.join(stateDirectory, "events");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  };

  const rolloutEvents = (digest: string): string[] => [
    `deploy discord-bot-ts_staging ${digest}`,
    `deploy discord-bot-ts_production ${digest}`,
    "rm discord-bot-ts_staging",
  ];

  const waitForStaging = async (digest: string): Promise<void> => vi.waitFor(() => {
    expect(events()).toContain(`deploy discord-bot-ts_staging ${digest}`);
  }, {timeout: 10_000});

  const waitForRequest = async (digest: string): Promise<void> => {
    await vi.waitFor(() => {
      expect(readFileSync(path.join(directory, ".redeploy.latest"), "utf8").trim()).toBe(digest);
    }, {timeout: 10_000});
    // Leaves time for an unlocked script to start its rollout.
    await delay(300);
  };

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "redeploy-test-"));
    stubDirectory = path.join(directory, "bin");
    stateDirectory = path.join(directory, "state");
    mkdirSync(stubDirectory);
    mkdirSync(stateDirectory);
    writeExecutable(path.join(stubDirectory, "docker"), dockerStub);
    writeExecutable(path.join(stubDirectory, "cosign"), cosignStub);
    writeExecutable(path.join(stubDirectory, "sleep"), "#!/bin/bash\n");
    if (spawnSync("flock", ["--version"]).error) {
      writeExecutable(path.join(stubDirectory, "flock"), flockStub);
    }

    for (const stage of ["staging", "production"]) {
      writeFileSync(
        path.join(directory, `docker-compose-${stage}.yml`),
        "services:\n  bot:\n    image: ${DISCORD_BOT_IMAGE}\n",
      );
    }

    installScript();
  });

  afterEach(() => {
    rmSync(directory, {recursive: true, force: true});
  });

  test("starts a rollout only after the running one has finished", async () => {
    hold(firstDigest);
    const first = redeploy(firstDigest);
    await waitForStaging(firstDigest);
    const second = redeploy(secondDigest);
    await waitForRequest(secondDigest);
    release(firstDigest);

    expect(await first).toMatchObject({exitCode: 0});
    expect(await second).toMatchObject({exitCode: 0});
    expect(events()).toEqual([...rolloutEvents(firstDigest), ...rolloutEvents(secondDigest)]);
  }, 30_000);

  test("skips a waiting rollout once a newer one is requested", async () => {
    hold(firstDigest);
    const first = redeploy(firstDigest);
    await waitForStaging(firstDigest);
    const second = redeploy(secondDigest);
    await waitForRequest(secondDigest);
    const third = redeploy(thirdDigest);
    await waitForRequest(thirdDigest);
    release(firstDigest);

    expect(await first).toMatchObject({exitCode: 0});
    expect(await second).toMatchObject({exitCode: 0, output: expect.stringContaining("supersedes")});
    expect(await third).toMatchObject({exitCode: 0});
    expect(events()).toEqual([...rolloutEvents(firstDigest), ...rolloutEvents(thirdDigest)]);
  }, 30_000);

  test("does not let an unsigned request displace a waiting rollout", async () => {
    hold(firstDigest);
    const first = redeploy(firstDigest);
    await waitForStaging(firstDigest);
    const second = redeploy(secondDigest);
    await waitForRequest(secondDigest);

    expect(await redeploy(unsignedDigest)).toMatchObject({exitCode: 42});
    release(firstDigest);

    expect(await first).toMatchObject({exitCode: 0});
    expect(await second).toMatchObject({exitCode: 0});
    expect(events()).toEqual([...rolloutEvents(firstDigest), ...rolloutEvents(secondDigest)]);
  }, 30_000);

  test("gives up without deploying when the lock stays taken", async () => {
    installScript(1);
    hold(firstDigest);
    const first = redeploy(firstDigest);
    await waitForStaging(firstDigest);

    expect(await redeploy(secondDigest)).toMatchObject({
      exitCode: 25,
      output: expect.stringContaining("Could not acquire the redeploy lock"),
    });
    release(firstDigest);

    expect(await first).toMatchObject({exitCode: 0});
    expect(events()).toEqual(rolloutEvents(firstDigest));
  }, 30_000);
});
