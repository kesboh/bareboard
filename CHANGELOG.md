# Bareboard changelog

## 1.1 · 27 December 2026

Press **N** and select a named net, or search **Tools → Nets**. The net inspector now includes **Impedance**, **Skew** and **Power** alongside **Overview**. All three run locally in the browser and desktop apps.

### Signal integrity

- Inspect single-ended and differential impedance along the entire net. The overlay follows local copper references, highlights gaps and distinguishes partial references, uncoupled runs and unsupported geometry.
- Find differential partners using board data, net names and routing. Pick a different partner directly on the board when needed.
- Pick endpoints to measure a path. Compare lengths, propagation delays and skew across a pair or a group of nets. Add or remove channels on the board.
- Review imported stackup values and edit foil thickness, dielectric gaps and material properties. The inspector flags assumed inputs and formula fallback.

### DC power integrity

- Choose suggested or manual sources, set series resistance and assign loads in mA or A. Select several pins on one component to share its total current.
- Model positive and negative supplies, including names such as `P1V8`, `N5V0` and `-12V`. Current arrows follow conventional current and voltage drop is reported as a loss of supply magnitude.
- Map current flow, current density, voltage drop and resistive losses across copper and vias. Inspect individual layers or choose **None** to keep the results visible without an overlay.
- Review delivered voltage, effective resistance, worst drop, copper losses and via currents. Enable temperature estimation to see copper heating under configurable ambient and cooling assumptions.

### Other improvements

- Improved ODB++ net identification and IPC-2581 handling of pads, plane boundaries and clearance geometry.
- Refined browser wheel zoom and added board feature details on hover.

The analysis tools provide engineering estimates. Check stackup assumptions, reference coverage and mesh warnings before relying on results. The thermal model covers copper heating and simplified cooling. Power analysis is DC only.

## 1.0 · 24 December 2026

- Released the offline viewer for Windows, Linux and standalone browsers with Gerber, Excellon, ODB++ and IPC-2581 support.
- Added board inspection, copper connectivity tracing, measurements, drill review and revision comparison.
