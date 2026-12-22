# Micro Garden

An indoor garden that waters and lights itself. An Arduino Uno reads four soil probes plus temperature, humidity and ambient light, runs two pumps and a grow light, and reports to a local web dashboard over USB.

Capstone project, ELG 4912 / ELG 4913, University of Ottawa.

| Prototype | Dashboard |
| --- | --- |
| <img src="docs/images/prototype.jpg" width="330" alt="Seed tray with four soil probes wired to a breadboard, relay modules and an Arduino Uno"> | <img src="docs/images/dashboard.png" width="430" alt="Dashboard showing temperature, humidity, light and soil readings with controls for two pumps"> |

<sub>The dashboard screenshot uses simulated sensor readings.</sub>

## How it works

```mermaid
flowchart LR
  subgraph Garden
    S[4 soil probes<br/>A1–A4]
    T[DHT11<br/>temp + humidity]
    L[Light sensor<br/>A0]
    P[2 pumps]
    G[Grow light]
  end
  S --> U[Arduino Uno<br/>control loop]
  T --> U
  L --> U
  U -->|relays| P
  U -->|relay| G
  U <-->|USB serial<br/>9600 baud| R[serial-reader.ps1]
  R <--> N[server.cjs<br/>Node HTTP API]
  N <--> D[Browser dashboard]
```

The control loop runs on the Arduino, so watering and lighting keep working when the computer is disconnected. The dashboard only observes and sends commands.

**Watering.** Each soil probe is assigned to one of the two pumps. When a pump's probes read dry, it runs for 2 seconds, then waits 30 seconds for the water to soak in before checking again. After 3 cycles without the soil recovering, that pump locks until someone inspects it and resets it. This keeps a loose probe or an empty reservoir from flooding the tray.

**Lighting.** The grow light turns on only inside a daily window centred on noon, and only when ambient light is low. Separate on and off levels stop it from flickering at the threshold.

**Plant presets.** Six plant groups, from microgreens to succulents, each set a soil threshold and a light window. Presets, probe assignments and light calibration are stored in EEPROM and survive a power cut. The clock does not, so set it again from the dashboard after a restart; automatic lighting stays off until then.

**Commands are confirmed.** The dashboard reports success only after the Arduino acknowledges a command or its telemetry shows the new setting. Otherwise it says the change was not confirmed.

## Run it

You need Windows, [Node.js](https://nodejs.org), and an Arduino Uno. There are no npm packages to install.

1. Open [`micro_garden_ui/micro_garden_ui.ino`](micro_garden_ui/micro_garden_ui.ino) in the Arduino IDE, install the *DHT sensor library* by Adafruit, and upload it to the Uno.
2. In PowerShell, from the repository root, set your board's port and start the server:

   ```powershell
   $env:ARDUINO_PORT = 'COM5'   # your port, from Device Manager
   node server.cjs
   ```

3. Open <http://127.0.0.1:3000>.

Without a board attached, the page still opens and shows the plant presets. Wiring, calibration and troubleshooting are in the [setup guide](dashboard/README.md).

## Results

The first-phase prototype (ELG 4912) was measured against its requirements in the [post-performance analysis](docs/post-performance-analysis.pdf):

| Metric | Target | Reported |
| --- | --- | --- |
| Continuous operation | ≥ 72 h | 72 h |
| System uptime | ≥ 95% | ~98% |
| Irrigation success rate | ≥ 90% | ~95% |

The dual-pump firmware and local dashboard came in the second phase. The setup guide lists [what has been verified on hardware and what has not](dashboard/README.md#testing-status).

## Repository layout

| Path | Contents |
| --- | --- |
| [`micro_garden_ui/`](micro_garden_ui) | Current Arduino firmware |
| [`server.cjs`](server.cjs), [`serial-reader.ps1`](serial-reader.ps1) | Local API and USB serial bridge |
| [`dashboard/`](dashboard) | Web dashboard, plant presets, setup guide |
| [`prototypes/`](prototypes) | Early single-pump and four-pump test sketches |
| [`docs/`](docs) | [Architecture](docs/architecture.pdf), [project plan](docs/project-plan.pdf), [post-performance analysis](docs/post-performance-analysis.pdf), [final presentation](docs/elg4912-final-presentation.pptx) |

More build photos are in the [prototype folder on Google Drive](https://drive.google.com/drive/folders/13bwW84Rvh4G-Fw1Pru08RFwvQtQt2cRF).

## Team

Lianyi (Richard) Chen, Mohammad Abbas, Hongru (Alan) Wang, Rafiullah Hamdard, Jonathan Aguilera
