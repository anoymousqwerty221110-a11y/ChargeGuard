# ChargeGuard

Lab energy-saving dashboard that monitors power draw of test equipment and automatically cuts power when devices finish charging or go idle.

## Features
- Live power simulation (140–145 W range for PCIe/GPU nodes)
- Auto shut-off with configurable delay and threshold
- Per-node control and history log
- Energy saved tracking
- Works fully offline in the browser (no server required)

## How to run
1. Download or clone this repository
2. Open `index.html` in Chrome or Edge
3. Click **Connect controller** → choose Simulated bench
4. Turn nodes on and watch the auto shut-off behaviour

## Current status
This is a working software prototype with full simulation.  
Real hardware control (Arduino + relays + current sensors) is prepared but not connected yet.

## Tech
- Pure HTML + JavaScript
- localStorage for persistence
- Progressive Web App ready (manifest included)
## Screenshots

![ChargeGuard running](Screenshot.png)
![new security feature](Screenshot 2026-12-08 010200.png)
