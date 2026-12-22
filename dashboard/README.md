# Dashboard and firmware setup

## Start the UI

Use Windows PowerShell and Node.js. Open PowerShell in the repository root and run `node server.cjs`, then visit [http://127.0.0.1:3000](http://127.0.0.1:3000). Keep PowerShell open. This local server serves the HTML, JavaScript, and API. Use the URL to open the dashboard. With the Arduino disconnected, plant profiles and examples are available for preview.

## Upload and connect an Arduino Uno

1. Disconnect the pumps' and grow light's load power for bench testing. Connect the Uno by USB.
2. Stop the dashboard server with **Ctrl+C**. Close Serial Monitor and Serial Plotter if open.
3. In Arduino IDE, open [micro_garden_ui.ino](../micro_garden_ui/micro_garden_ui.ino). Install **Arduino AVR Boards**, **DHT sensor library by Adafruit**, and **Adafruit Unified Sensor** if missing.
4. Select **Arduino Uno** and the actual USB serial port. Click **Verify**, then **Upload**. Wait for **Done uploading**.
5. In the repository root, start the server using the board's actual port:

```powershell
[System.IO.Ports.SerialPort]::GetPortNames()
$env:ARDUINO_PORT = 'COM5' # Replace with the USB port shown in Device Manager
node server.cjs
```

| Device | Uno signal pin |
| --- | --- |
| Soil probes 1–4, analog output | A1–A4 respectively |
| Ambient light, analog output | A0 |
| DHT11 data | D2 |
| Pump 1 relay input | D8, active low |
| Pump 2 relay input | D6, active low |
| Grow-light relay input | D7, active high |

## Initial configuration

- In **Control options**, enter the local time and click **Set Arduino time**. Set it again after a board reset. Auto lighting stays off until the clock is set.
- Choose **Custom · Individual control** or apply a plant group. Plant profiles set soil thresholds and a daily automatic-light window centered on noon. Temperature and humidity targets drive warnings.
- In **Irrigation**, assign the probes to the pumps and choose each pump's watering rule. Verify the mapping with the loads disconnected. Unlocking a pump can immediately trigger watering if its soil rule is met.
- Under **Light calibration**, capture or enter the covered and uncovered A0 readings and apply them. Confirm sensor and relay behavior before powering the loads.

## Verify and troubleshoot

- Expect **Live · COMx** and an advancing **Last sample** in the dashboard. To check the backend, run `Invoke-RestMethod http://127.0.0.1:3000/api/status` twice a few seconds apart. Look for `fresh: true` and a changing `lastAt`.
- **No COM port**. Check Device Manager, try a known-good USB data cable and a different port, and identify the USB serial adapter before starting the dashboard.
- **Port busy**. Stop the dashboard server before uploading or using Serial Monitor. Closing the browser tab leaves the server running.
- **Waiting for data**. Check the selected port and use the current Uno firmware. The serial bridge uses **9600 baud** and reconnects after 12 seconds without telemetry.
- **Only temperature/humidity unavailable**. Check the DHT11 data wire on D2, supply, and ground. Check the pull-up if using a bare sensor.
- **Blank page**. Open the dashboard through `http://127.0.0.1:3000` with the server running, not by opening `index.html` directly. Use Edge or Chrome.

## Continue on another computer

Clone the repository, or run `git pull` in an existing checkout. Install Node.js and Arduino IDE if they are missing. The server must run on the same computer as the USB-connected Uno. Start it as described in [Upload and connect an Arduino Uno](#upload-and-connect-an-arduino-uno).

## Testing status

Verified on hardware:

- The sketch compiled with Arduino AVR Boards 1.8.8, DHT sensor library 1.4.7, and Adafruit Unified Sensor 1.1.15.
- Telemetry from the four soil inputs and the DHT11 was received over COM5. The DHT11 sometimes returned `null`.
- Both pumps run two-second cycles, and the grow light responds to On, Off and Auto.
- The ambient light sensor was calibrated on the final build: 522 covered, 892 uncovered, on at 40%.
- The team reported a 72-hour endurance trial.

Not yet verified:

- Behavior with a disconnected or faulty soil probe
- Water delivered per cycle and how evenly it spreads
- Saved settings after a power cut
- Dashboard rendering in every browser. One blank page was reported.

Remaining work:

1. Calibrate the soil sensors. The Custom profile uses a threshold of 550 ADC.
2. Investigate the intermittent DHT11 failures.
3. Save telemetry over time, so uptime and watering accuracy can be calculated.

## Where to make changes

| File | Responsibility |
| --- | --- |
| [index.html](index.html) and [app.js](app.js) | Dashboard layout, alerts, logs, and controls |
| [plant-profiles.json](plant-profiles.json) | Plant group labels and displayed targets |
| [server.cjs](../server.cjs) and [serial-reader.ps1](../serial-reader.ps1) | HTTP API and Windows USB serial bridge |
| [micro_garden_ui.ino](../micro_garden_ui/micro_garden_ui.ino) | Active Uno sketch, relay logic, schedules, and stored settings |

Refresh the browser after changing the UI. Restart the server after changing the backend, serial bridge, or profile JSON. Keep the firmware thresholds and lighting hours in sync with the profile JSON. Recompile and upload after firmware changes.
