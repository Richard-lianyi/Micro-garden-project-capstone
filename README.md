# Micro-garden-project-capstone
# 🌱 Micro Garden – Automated Smart Irrigation System

## Overview

Micro Garden is an automated indoor smart irrigation system designed to monitor soil moisture and water plants automatically. The system uses multiple soil moisture sensors and water pumps to create independent watering zones and maintain optimal plant conditions.

## Open the dashboard on Windows

Install Node.js and use Windows PowerShell. From the repository root, run:

```powershell
node server.cjs
```

Open [the local dashboard](http://127.0.0.1:3000) in your browser and leave the terminal running. The page supports offline previews. Live readings and hardware controls require a USB-connected Arduino Uno. No npm installation is required.

The server defaults to `COM5`. For live use, check **Device Manager → Ports (COM & LPT)** and set the actual port in the same PowerShell window before starting the server:

```powershell
$env:ARDUINO_PORT = 'COM5' # Replace with your board's actual port
node server.cjs
```

Press **Ctrl+C** in the server terminal to release the port before uploading firmware or opening Arduino Serial Monitor.

See the [dashboard and firmware setup guide](dashboard/README.md) for flashing, wiring, initial configuration, troubleshooting, and source file locations.

## Features

- Automatic soil moisture monitoring  
- Multi-zone irrigation system  
- Timed watering control  
- Arduino-based embedded system  
- Low-cost and scalable design  

## How It Works

The system continuously monitors soil moisture levels. When the soil becomes dry, the corresponding watering system is activated for a fixed duration. This approach helps prevent overwatering and improves water efficiency.

Visual prototype：https://drive.google.com/drive/u/1/folders/13bwW84Rvh4G-Fw1Pru08RFwvQtQt2cRF

## Purpose

This project was developed to explore embedded systems, sensor integration, and automation for smart indoor gardening applications.

## Author
Lianyi (Richard) Chen,
Mohammad Abbas,
Hongru (Alan) Wang,
Rafiullah Hamdard,
Jonathan Aguilera
