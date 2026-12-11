# NVIDIA Brev deployment

This folder makes Exelyn Babu reproducible on an NVIDIA Brev GPU instance.


## Brev Launchable

Create a Launchable in the Brev Console with a GPU instance and choose Docker Compose as the software configuration. Point it at `deploy/brev-compose.yaml` and add these launch parameters:

| Parameter | Required | Purpose |
| --- | --- | --- |
| `NIM_IMAGE` | yes | NIM container image for the selected GPU |
| `NGC_API_KEY` | yes | NGC access key used by the NIM container |
| `NIM_MODEL` | no | Model id served by NIM and used by the agent |
| `NIM_API_KEY` | no | Only needed when the NIM container enforces an API key |

The combined compose file starts the NIM container, waits for its health check, then starts Exelyn Babu against `http://nim:8000/v1`. Use the base `docker-compose.yml` instead when the Launchable should call a cloud NIM endpoint.

## Cloud NIM

Set the endpoint and key on the Brev host, then run the setup script:

```bash
export NIM_BASE_URL=https://integrate.api.nvidia.com/v1
export NIM_API_KEY=nvapi-...
bash deploy/brev-setup.sh
node main.js
```

The script checks the runtime, writes the NIM settings to `.env` when missing, installs production dependencies, and runs `node main.js --check`.

## Self-hosted NIM container

Use the NIM image and model catalog entry for your GPU and license:

```bash
export NIM_IMAGE=nvcr.io/nim/<publisher>/<model>:<tag>
export NGC_API_KEY=...
export NIM_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
bash deploy/brev-setup.sh
```

The script starts the container with `--gpus all`, waits for `GET /v1/models`, and points Exelyn Babu at `http://127.0.0.1:8000/v1`.

## Docker Compose

```bash
cp .env.example .env
# Set NIM_IMAGE and NGC_API_KEY in .env for a local NIM container.
docker compose -f docker-compose.yml -f docker-compose.nim.yml up --build
```

For cloud NIM, use the base compose file and set `NIM_BASE_URL` / `NIM_API_KEY`:

```bash
docker compose up --build
```

## Benchmark

```bash
node benchmarks/run-nim-benchmark.js \
  --provider nvidia \
  --base-url "$NIM_BASE_URL" \
  --model "$NIM_MODEL" \
  --out benchmarks/results/brev.json
```

Use `--providers nvidia,local` to compare two configured endpoints. The runner copies the coding fixture into a temporary workspace, so it does not modify the repository.
