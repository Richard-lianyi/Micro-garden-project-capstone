# Micro Garden

An indoor garden that waters and lights itself. An Arduino Uno reads four soil probes plus temperature, humidity and ambient light, runs two pumps and a grow light, and reports to a local web dashboard over USB.

Capstone project, ELG 4912 / ELG 4913, University of Ottawa.

| Final build | Dashboard |
| --- | --- |
| <img src="docs/images/greenhouse.jpg" width="430" alt="Tabletop greenhouse with two planting trays, soil probes, tubing and a water reservoir"> | <img src="docs/images/dashboard.png" width="330" alt="Dashboard showing temperature, humidity, light and soil readings with controls for two pumps"> |

<sub>The dashboard screenshot uses simulated sensor readings.</sub>

<img src="docs/images/demo.gif" width="560" alt="Water flowing into a planting tray, then the grow light being switched on and off from the dashboard">

A watering cycle, then the grow light switched on and off from the dashboard. The full one-minute [demo video](https://github.com/Richard-lianyi/Micro-garden-project-capstone/raw/main/docs/infomercial.mp4) (6 MB download) is made in the style of a TV infomercial.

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

**Watering.** Each soil probe is assigned to one of the two pumps. When a pump's probes read dry, it runs for 2 seconds, then waits 30 seconds for the water to soak in before checking again. After 3 cycles without the soil recovering, that pump locks until someone inspects it and resets it. This limits how much a faulty probe can overwater the tray.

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

## From bench to greenhouse

The project ran over two terms. The first proved the idea on an open bench. The second turned it into an enclosed system.

<img src="docs/images/bench-prototype.jpg" width="260" alt="First prototype: a seed tray with four soil probes wired to a breadboard, relay modules and an Arduino Uno">

| | First prototype (ELG 4912) | Final build (ELG 4913) |
| --- | --- | --- |
| Setup | Open bench | Tabletop greenhouse with reservoir and drainage |
| Irrigation | One pump | Two pumps with assignable probes |
| Endurance trial | 72 h | 72 h |
| System uptime | ~98% | Not calculated |
| Irrigation success rate | ~95% | Works in automatic and manual modes; rate not measured |
| Total cost | CAD 160.45 | CAD 197.50 |

Results are as reported by the team in the [first](docs/elg4912/post-performance-analysis.pdf) and [final](docs/elg4913/post-performance-analysis.pdf) post-performance analyses.

### What we learned

- **Measure flow before choosing a pump.** The first pump delivered too much water, and unevenly. Short timed bursts and separate zones now keep each dose small.
- **Fix the enclosure layout before buying parts.** The original grow light did not fit the greenhouse.
- **Check boards and serial ports early.** Some Arduino boards failed or would not connect, which cost integration time.

### What we would add next

- Detect a faulty or disconnected soil probe and stop watering that zone
- Save readings over time, so uptime and watering accuracy can be calculated
- Sense the reservoir level, so a pump cannot run dry

The setup guide lists [what has been verified on hardware and what has not](dashboard/README.md#testing-status).

## Repository layout

| Path | Contents |
| --- | --- |
| [`micro_garden_ui/`](micro_garden_ui) | Current Arduino firmware |
| [`server.cjs`](server.cjs), [`serial-reader.ps1`](serial-reader.ps1) | Local API and USB serial bridge |
| [`dashboard/`](dashboard) | Web dashboard, plant presets, setup guide |
| [`prototypes/`](prototypes) | Early single-pump and four-pump test sketches |
| [`docs/elg4913/`](docs/elg4913) | Final reports: [architecture](docs/elg4913/architecture.pdf), [project plan](docs/elg4913/project-plan.pdf), [post-performance analysis](docs/elg4913/post-performance-analysis.pdf) |
| [`docs/elg4912/`](docs/elg4912) | First-term reports: [architecture](docs/elg4912/architecture.pdf), [project plan](docs/elg4912/project-plan.pdf), [post-performance analysis](docs/elg4912/post-performance-analysis.pdf), [presentation](docs/elg4912/final-presentation.pptx) |

More photos of the first prototype are in the [prototype folder on Google Drive](https://drive.google.com/drive/folders/13bwW84Rvh4G-Fw1Pru08RFwvQtQt2cRF).

## Team

| Member | Main responsibilities |
| --- | --- |
| Lianyi (Richard) Chen | Hardware and software development |
| Mohammad Abbas | Software development, data analysis |
| Jonathan Aguilera | Software development, data analysis |
| Hongru (Alan) Wang | Hardware development, data analysis |
| Rafiullah Hamdard | Documentation, data analysis |
