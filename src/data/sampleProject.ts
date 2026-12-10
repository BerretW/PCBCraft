import type { EagleProject } from '../types/eagle';
import { DEFAULT_NET_CLASSES } from '../engine/netRules';

export function createSampleProject(): EagleProject {
  return {
    id: 'proj_esp32_sensor_node',
    name: 'ESP32-S3_SensorNode',
    description: 'Compact 2-layer ESP32-S3 Wi-Fi/BLE IoT Sensor Board with USB-C, 3.3V LDO, BME280 I2C & Status LED',
    eagleVersion: '9.6.2',
    revision: 1,
    updatedAt: new Date().toISOString(),
    netClasses: DEFAULT_NET_CLASSES.map((c) => ({ ...c })),
    netRuleOverrides: {
      VBUS_5V: {
        signalName: 'VBUS_5V',
        netClassId: 1,
        widthMm: 0.5,
      },
    },
    diffPairs: [
      {
        id: 'dp_usb_data',
        name: 'USB_90R',
        posSignal: 'USB_DP',
        negSignal: 'USB_DM',
        widthMm: 0.254,
        gapMm: 0.2,
        maxSkewMm: 0.5,
        allowedLayers: 'both',
        noRightAngles: true,
        viaDrillMm: 0.3,
        viaDiameterMm: 0.65,
      },
    ],
    schematic: {
      grid: {
        distance: 2.54,
        unit: 'mm',
        display: true,
        style: 'lines',
        multiple: 1,
        altDistance: 1.27,
      },
      plainWires: [
        { id: 'frame1', x1: -10, y1: -50, x2: 145, y2: -50, width: 0.254, layer: 94 },
        { id: 'frame2', x1: 145, y1: -50, x2: 145, y2: 55, width: 0.254, layer: 94 },
        { id: 'frame3', x1: 145, y1: 55, x2: -10, y2: 55, width: 0.254, layer: 94 },
        { id: 'frame4', x1: -10, y1: 55, x2: -10, y2: -50, width: 0.254, layer: 94 },
      ],
      plainTexts: [
        { id: 'title1', x: 88, y: -46, size: 2.54, layer: 94, value: 'ESP32-S3 SENSOR NODE REV 1.2' },
        { id: 'title2', x: 88, y: -49, size: 1.524, layer: 94, value: 'SHEET 1/1  |  EAGLE 9.6.2 XML' },
      ],
      parts: [
        { name: 'J1', library: 'usb-c', deviceset: 'USB-C-16P', device: 'USB-C-SMD-16P', value: 'USB-C' },
        { name: 'VR1', library: 'power-regulators', deviceset: 'AMS1117-3.3', device: 'SOT-223', value: 'AMS1117-3.3' },
        { name: 'C1', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '10uF' },
        { name: 'C2', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '100nF' },
        { name: 'U1', library: 'esp32-modern', deviceset: 'ESP32-S3-WROOM-1', device: 'ESP32-S3-WROOM-1', value: 'ESP32-S3' },
        { name: 'R1', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '10k' },
        { name: 'R2', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '4.7k' },
        { name: 'R3', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '4.7k' },
        { name: 'R4', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '1k' },
        { name: 'D1', library: 'led-smd', deviceset: 'LED_0603', device: 'LED0603', value: 'GREEN' },
        { name: 'SW1', library: 'connectors', deviceset: 'SW_TACT', device: 'SW_TACT_SMD', value: 'RESET' },
        { name: 'U2', library: 'sensors', deviceset: 'BME280', device: 'LGA-8-BME280', value: 'BME280' },
        { name: 'J2', library: 'connectors', deviceset: 'PINHD-1X4', device: '1X04_2.54MM', value: 'I2C_EXT' },
      ],
      instances: [
        { id: 'inst_J1', part: 'J1', gate: 'G$1', x: 7.62, y: 27.94, rot: 0 },
        { id: 'inst_VR1', part: 'VR1', gate: 'G$1', x: 35.56, y: 30.48, rot: 0 },
        { id: 'inst_C1', part: 'C1', gate: 'G$1', x: 22.86, y: 17.78, rot: 90 },
        { id: 'inst_C2', part: 'C2', gate: 'G$1', x: 50.8, y: 17.78, rot: 90 },
        { id: 'inst_U1', part: 'U1', gate: 'G$1', x: 76.2, y: 10.16, rot: 0 },
        { id: 'inst_R1', part: 'R1', gate: 'G$1', x: 55.88, y: 17.78, rot: 0 },
        { id: 'inst_SW1', part: 'SW1', gate: 'G$1', x: 55.88, y: 2.54, rot: 0 },
        { id: 'inst_R4', part: 'R4', gate: 'G$1', x: 45.72, y: -15.24, rot: 0 },
        { id: 'inst_D1', part: 'D1', gate: 'G$1', x: 30.48, y: -15.24, rot: 180 },
        { id: 'inst_R2', part: 'R2', gate: 'G$1', x: 101.6, y: 27.94, rot: 90 },
        { id: 'inst_R3', part: 'R3', gate: 'G$1', x: 109.22, y: 27.94, rot: 90 },
        { id: 'inst_U2', part: 'U2', gate: 'G$1', x: 116.84, y: 10.16, rot: 0 },
        { id: 'inst_J2', part: 'J2', gate: 'G$1', x: 129.54, y: -15.24, rot: 0 },
      ],
      nets: [
        {
          name: 'VBUS_5V',
          netClass: 1,
          segments: [
            {
              id: 'seg_vbus',
              pinrefs: [
                { part: 'J1', gate: 'G$1', pin: 'VBUS' },
                { part: 'VR1', gate: 'G$1', pin: 'VIN' },
                { part: 'C1', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'nw_vb1', x1: 15.24, y1: 33.02, x2: 27.94, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'nw_vb2', x1: 22.86, y1: 33.02, x2: 22.86, y2: 22.86, width: 0.254, layer: 91 },
              ],
              junctions: [{ id: 'j_vb1', x: 22.86, y: 33.02 }],
              labels: [{ id: 'l_vb1', x: 17.78, y: 33.5, size: 1.524, layer: 95, xref: true }],
            },
          ],
        },
        {
          name: '+3V3',
          netClass: 1,
          segments: [
            {
              id: 'seg_3v3',
              pinrefs: [
                { part: 'VR1', gate: 'G$1', pin: 'VOUT' },
                { part: 'C2', gate: 'G$1', pin: '2' },
                { part: 'U1', gate: 'G$1', pin: '3V3' },
                { part: 'R1', gate: 'G$1', pin: '1' },
                { part: 'R2', gate: 'G$1', pin: '2' },
                { part: 'R3', gate: 'G$1', pin: '2' },
                { part: 'U2', gate: 'G$1', pin: 'VDD' },
                { part: 'J2', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'nw_3v1', x1: 43.18, y1: 33.02, x2: 63.5, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'nw_3v2', x1: 63.5, y1: 33.02, x2: 63.5, y2: 20.32, width: 0.254, layer: 91 },
                { id: 'nw_3v3', x1: 50.8, y1: 33.02, x2: 50.8, y2: 22.86, width: 0.254, layer: 91 },
                { id: 'nw_3v4', x1: 50.8, y1: 22.86, x2: 50.8, y2: 17.78, width: 0.254, layer: 91 },
                { id: 'nw_3v5', x1: 63.5, y1: 33.02, x2: 109.22, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'nw_3v6', x1: 109.22, y1: 33.02, x2: 109.22, y2: 12.7, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'j_3v1', x: 50.8, y: 33.02 },
                { id: 'j_3v2', x: 63.5, y: 33.02 },
                { id: 'j_3v3', x: 101.6, y: 33.02 },
              ],
              labels: [{ id: 'l_3v1', x: 45.72, y: 33.6, size: 1.524, layer: 95, xref: true }],
            },
          ],
        },
        {
          name: 'GND',
          netClass: 1,
          segments: [
            {
              id: 'seg_gnd',
              pinrefs: [
                { part: 'J1', gate: 'G$1', pin: 'GND' },
                { part: 'VR1', gate: 'G$1', pin: 'GND' },
                { part: 'C1', gate: 'G$1', pin: '1' },
                { part: 'C2', gate: 'G$1', pin: '1' },
                { part: 'U1', gate: 'G$1', pin: 'GND' },
                { part: 'SW1', gate: 'G$1', pin: '1' },
                { part: 'D1', gate: 'G$1', pin: 'K' },
                { part: 'U2', gate: 'G$1', pin: 'GND' },
                { part: 'J2', gate: 'G$1', pin: '1' },
              ],
              wires: [
                { id: 'nw_g1', x1: 15.24, y1: 22.86, x2: 15.24, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g2', x1: 15.24, y1: -25.4, x2: 124.46, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g3', x1: 22.86, y1: 12.7, x2: 22.86, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g4', x1: 35.56, y1: 22.86, x2: 35.56, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g5', x1: 50.8, y1: 12.7, x2: 50.8, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g6', x1: 63.5, y1: 0, x2: 63.5, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g7', x1: 109.22, y1: 7.62, x2: 109.22, y2: -25.4, width: 0.254, layer: 91 },
                { id: 'nw_g8', x1: 124.46, y1: -11.43, x2: 124.46, y2: -25.4, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'j_g1', x: 22.86, y: -25.4 },
                { id: 'j_g2', x: 35.56, y: -25.4 },
                { id: 'j_g3', x: 50.8, y: -25.4 },
                { id: 'j_g4', x: 63.5, y: -25.4 },
                { id: 'j_g5', x: 109.22, y: -25.4 },
              ],
              labels: [{ id: 'l_gnd', x: 70, y: -24.8, size: 1.524, layer: 95, xref: true }],
            },
          ],
        },
        {
          name: 'ESP_EN',
          netClass: 0,
          segments: [
            {
              id: 'seg_en',
              pinrefs: [
                { part: 'R1', gate: 'G$1', pin: '2' },
                { part: 'U1', gate: 'G$1', pin: 'EN' },
                { part: 'SW1', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'nw_en1', x1: 60.96, y1: 17.78, x2: 63.5, y2: 17.78, width: 0.1524, layer: 91 },
                { id: 'nw_en2', x1: 60.96, y1: 17.78, x2: 60.96, y2: 2.54, width: 0.1524, layer: 91 },
              ],
              junctions: [{ id: 'j_en1', x: 60.96, y: 17.78 }],
              labels: [{ id: 'l_en', x: 60.96, y: 10.16, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'USB_DM',
          netClass: 0,
          segments: [
            {
              id: 'seg_dm',
              pinrefs: [
                { part: 'J1', gate: 'G$1', pin: 'D-' },
                { part: 'U1', gate: 'G$1', pin: 'D-' },
              ],
              wires: [
                { id: 'nw_dm1', x1: 15.24, y1: 30.48, x2: 15.24, y2: 43.18, width: 0.1524, layer: 91 },
                { id: 'nw_dm2', x1: 15.24, y1: 43.18, x2: 91.44, y2: 43.18, width: 0.1524, layer: 91 },
                { id: 'nw_dm3', x1: 91.44, y1: 43.18, x2: 91.44, y2: 17.78, width: 0.1524, layer: 91 },
                { id: 'nw_dm4', x1: 91.44, y1: 17.78, x2: 88.9, y2: 17.78, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'l_dm', x: 52, y: 43.8, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'USB_DP',
          netClass: 0,
          segments: [
            {
              id: 'seg_dp',
              pinrefs: [
                { part: 'J1', gate: 'G$1', pin: 'D+' },
                { part: 'U1', gate: 'G$1', pin: 'D+' },
              ],
              wires: [
                { id: 'nw_dp1', x1: 15.24, y1: 27.94, x2: 17.78, y2: 27.94, width: 0.1524, layer: 91 },
                { id: 'nw_dp2', x1: 17.78, y1: 27.94, x2: 17.78, y2: 40.64, width: 0.1524, layer: 91 },
                { id: 'nw_dp3', x1: 17.78, y1: 40.64, x2: 93.98, y2: 40.64, width: 0.1524, layer: 91 },
                { id: 'nw_dp4', x1: 93.98, y1: 40.64, x2: 93.98, y2: 15.24, width: 0.1524, layer: 91 },
                { id: 'nw_dp5', x1: 93.98, y1: 15.24, x2: 88.9, y2: 15.24, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'l_dp', x: 52, y: 41.2, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'I2C_SDA',
          netClass: 0,
          segments: [
            {
              id: 'seg_sda',
              pinrefs: [
                { part: 'U1', gate: 'G$1', pin: 'SDA' },
                { part: 'R2', gate: 'G$1', pin: '1' },
                { part: 'U2', gate: 'G$1', pin: 'SDA' },
                { part: 'J2', gate: 'G$1', pin: '3' },
              ],
              wires: [
                { id: 'nw_sda1', x1: 88.9, y1: 10.16, x2: 101.6, y2: 10.16, width: 0.1524, layer: 91 },
                { id: 'nw_sda2', x1: 101.6, y1: 10.16, x2: 101.6, y2: 22.86, width: 0.1524, layer: 91 },
                { id: 'nw_sda3', x1: 101.6, y1: 10.16, x2: 101.6, y2: 12.7, width: 0.1524, layer: 91 },
                { id: 'nw_sda4', x1: 101.6, y1: 10.16, x2: 101.6, y2: -16.51, width: 0.1524, layer: 91 },
                { id: 'nw_sda5', x1: 101.6, y1: -16.51, x2: 124.46, y2: -16.51, width: 0.1524, layer: 91 },
              ],
              junctions: [{ id: 'j_sda1', x: 101.6, y: 10.16 }],
              labels: [{ id: 'l_sda', x: 93, y: 10.7, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'I2C_SCL',
          netClass: 0,
          segments: [
            {
              id: 'seg_scl',
              pinrefs: [
                { part: 'U1', gate: 'G$1', pin: 'SCL' },
                { part: 'R3', gate: 'G$1', pin: '1' },
                { part: 'U2', gate: 'G$1', pin: 'SCL' },
                { part: 'J2', gate: 'G$1', pin: '4' },
              ],
              wires: [
                { id: 'nw_scl1', x1: 88.9, y1: 7.62, x2: 104.14, y2: 7.62, width: 0.1524, layer: 91 },
                { id: 'nw_scl2', x1: 104.14, y1: 7.62, x2: 104.14, y2: 22.86, width: 0.1524, layer: 91 },
                { id: 'nw_scl3', x1: 104.14, y1: 22.86, x2: 109.22, y2: 22.86, width: 0.1524, layer: 91 },
                { id: 'nw_scl4', x1: 104.14, y1: 7.62, x2: 104.14, y2: -19.05, width: 0.1524, layer: 91 },
                { id: 'nw_scl5', x1: 104.14, y1: -19.05, x2: 124.46, y2: -19.05, width: 0.1524, layer: 91 },
              ],
              junctions: [{ id: 'j_scl1', x: 104.14, y: 7.62 }],
              labels: [{ id: 'l_scl', x: 93, y: 8.1, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'LED_DRV',
          netClass: 0,
          segments: [
            {
              id: 'seg_led1',
              pinrefs: [
                { part: 'U1', gate: 'G$1', pin: 'IO4' },
                { part: 'R4', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'nw_l1', x1: 63.5, y1: 12.7, x2: 50.8, y2: 12.7, width: 0.1524, layer: 91 },
                { id: 'nw_l2', x1: 50.8, y1: 12.7, x2: 50.8, y2: -15.24, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'l_led', x: 52, y: -14.5, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'LED_ANODE',
          netClass: 0,
          segments: [
            {
              id: 'seg_led2',
              pinrefs: [
                { part: 'R4', gate: 'G$1', pin: '1' },
                { part: 'D1', gate: 'G$1', pin: 'A' },
              ],
              wires: [{ id: 'nw_l3', x1: 40.64, y1: -15.24, x2: 34.29, y2: -15.24, width: 0.1524, layer: 91 }],
              junctions: [],
              labels: [],
            },
          ],
        },
      ],
    },
    board: {
      grid: {
        distance: 1.27,
        unit: 'mm',
        display: true,
        style: 'lines',
        multiple: 1,
        altDistance: 0.254,
      },
      widthMm: 56,
      heightMm: 36,
      plainWires: [
        { id: 'dim1', x1: 0, y1: 0, x2: 56, y2: 0, width: 0.15, layer: 20 },
        { id: 'dim2', x1: 56, y1: 0, x2: 56, y2: 36, width: 0.15, layer: 20 },
        { id: 'dim3', x1: 56, y1: 36, x2: 0, y2: 36, width: 0.15, layer: 20 },
        { id: 'dim4', x1: 0, y1: 36, x2: 0, y2: 0, width: 0.15, layer: 20 },
      ],
      plainTexts: [
        { id: 'bt1', x: 4, y: 2.2, size: 1.4, layer: 21, value: 'ESP32-S3 NODE v1.2' },
        { id: 'bt2', x: 37, y: 2.2, size: 1.1, layer: 21, value: 'EAGLE CLOUD' },
      ],
      holes: [
        { id: 'mh1', x: 3, y: 3, drill: 2.6 },
        { id: 'mh2', x: 53, y: 3, drill: 2.6 },
        { id: 'mh3', x: 3, y: 33, drill: 2.6 },
        { id: 'mh4', x: 53, y: 33, drill: 2.6 },
      ],
      elements: [
        { id: 'el_J1', name: 'J1', library: 'usb-c', packageName: 'USB-C-SMD-16P', value: 'USB-C', x: 4.5, y: 18, rot: 270, mirrored: false },
        { id: 'el_VR1', name: 'VR1', library: 'power-regulators', packageName: 'SOT-223', value: 'AMS1117-3.3', x: 16, y: 26, rot: 0, mirrored: false },
        { id: 'el_C1', name: 'C1', library: 'rcl', packageName: 'C0603', value: '10uF', x: 12, y: 19, rot: 90, mirrored: false },
        { id: 'el_C2', name: 'C2', library: 'rcl', packageName: 'C0603', value: '100nF', x: 22, y: 26, rot: 90, mirrored: false },
        { id: 'el_U1', name: 'U1', library: 'esp32-modern', packageName: 'ESP32-S3-WROOM-1', value: 'ESP32-S3', x: 39, y: 18, rot: 270, mirrored: false },
        { id: 'el_R1', name: 'R1', library: 'rcl', packageName: 'R0603', value: '10k', x: 22, y: 18, rot: 0, mirrored: false },
        { id: 'el_SW1', name: 'SW1', library: 'connectors', packageName: 'SW_TACT_SMD', value: 'RESET', x: 14, y: 9, rot: 0, mirrored: false },
        { id: 'el_R4', name: 'R4', library: 'rcl', packageName: 'R0603', value: '1k', x: 24, y: 12, rot: 0, mirrored: false },
        { id: 'el_D1', name: 'D1', library: 'led-smd', packageName: 'LED0603', value: 'GREEN', x: 24, y: 7, rot: 0, mirrored: false },
        { id: 'el_R2', name: 'R2', library: 'rcl', packageName: 'R0603', value: '4.7k', x: 31, y: 31, rot: 0, mirrored: false },
        { id: 'el_R3', name: 'R3', library: 'rcl', packageName: 'R0603', value: '4.7k', x: 37, y: 31, rot: 0, mirrored: false },
        { id: 'el_U2', name: 'U2', library: 'sensors', packageName: 'LGA-8-BME280', value: 'BME280', x: 31, y: 8, rot: 0, mirrored: false },
        { id: 'el_J2', name: 'J2', library: 'connectors', packageName: '1X04_2.54MM', value: 'I2C_EXT', x: 42, y: 6, rot: 0, mirrored: false },
      ],
      signals: [
        {
          name: 'VBUS_5V',
          contactrefs: [
            { element: 'J1', pad: 'VBUS' },
            { element: 'VR1', pad: '3' },
            { element: 'C1', pad: '2' },
          ],
          wires: [
            { id: 'tr_vb1', x1: 7.4, y1: 20.5, x2: 12, y2: 20.5, width: 0.6, layer: 1 },
            { id: 'tr_vb2', x1: 12, y1: 20.5, x2: 12, y2: 19.8, width: 0.6, layer: 1 },
            { id: 'tr_vb3', x1: 12, y1: 20.5, x2: 18.3, y2: 22.9, width: 0.6, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: '+3V3',
          contactrefs: [
            { element: 'VR1', pad: '2' },
            { element: 'C2', pad: '2' },
            { element: 'U1', pad: '1' },
            { element: 'R1', pad: '1' },
            { element: 'R2', pad: '2' },
            { element: 'R3', pad: '2' },
            { element: 'U2', pad: '1' },
            { element: 'J2', pad: '2' },
          ],
          wires: [
            { id: 'tr_3v1', x1: 16, y1: 22.9, x2: 16, y2: 28, width: 0.5, layer: 1 },
            { id: 'tr_3v2', x1: 16, y1: 28, x2: 22, y2: 28, width: 0.5, layer: 1 },
            { id: 'tr_3v3', x1: 22, y1: 28, x2: 22, y2: 26.8, width: 0.5, layer: 1 },
            { id: 'tr_3v4', x1: 22, y1: 28, x2: 31.8, y2: 31, width: 0.4, layer: 1 },
            { id: 'tr_3v5', x1: 31.8, y1: 31, x2: 37.8, y2: 31, width: 0.4, layer: 1 },
            { id: 'tr_3v6', x1: 37.8, y1: 31, x2: 43.5, y2: 26.7, width: 0.4, layer: 1 },
          ],
          vias: [{ id: 'via_3v1', x: 25, y: 24, drill: 0.35, diameter: 0.7, extent: '1-16' }],
          polygons: [],
        },
        {
          name: 'GND',
          contactrefs: [
            { element: 'J1', pad: 'GND' },
            { element: 'VR1', pad: '1' },
            { element: 'C1', pad: '1' },
            { element: 'C2', pad: '1' },
            { element: 'U1', pad: '6' },
            { element: 'SW1', pad: '1' },
            { element: 'D1', pad: 'K' },
            { element: 'U2', pad: '2' },
            { element: 'J2', pad: '1' },
          ],
          wires: [
            { id: 'tr_g1', x1: 7.4, y1: 15.5, x2: 10.6, y2: 15.5, width: 0.5, layer: 16 },
            { id: 'tr_g2', x1: 10.6, y1: 15.5, x2: 10.6, y2: 9, width: 0.5, layer: 16 },
            { id: 'tr_g3', x1: 10.6, y1: 9, x2: 24.8, y2: 7, width: 0.5, layer: 16 },
            { id: 'tr_g4', x1: 24.8, y1: 7, x2: 29.9, y2: 7.3, width: 0.5, layer: 16 },
            { id: 'tr_g5', x1: 29.9, y1: 7.3, x2: 38.19, y2: 6, width: 0.5, layer: 16 },
          ],
          vias: [
            { id: 'via_g1', x: 7.4, y: 15.5, drill: 0.35, diameter: 0.7, extent: '1-16' },
            { id: 'via_g2', x: 10.6, y: 9, drill: 0.35, diameter: 0.7, extent: '1-16' },
            { id: 'via_g3', x: 24.8, y: 7, drill: 0.35, diameter: 0.7, extent: '1-16' },
            { id: 'via_g4', x: 29.9, y: 7.3, drill: 0.35, diameter: 0.7, extent: '1-16' },
          ],
          polygons: [
            {
              id: 'poly_gnd_bot',
              layer: 16,
              width: 0.254,
              isolate: 0.3048,
              vertices: [
                { x: 1, y: 1 },
                { x: 55, y: 1 },
                { x: 55, y: 35 },
                { x: 1, y: 35 },
              ],
            },
          ],
        },
        {
          name: 'ESP_EN',
          contactrefs: [
            { element: 'R1', pad: '2' },
            { element: 'U1', pad: '2' },
            { element: 'SW1', pad: '2' },
          ],
          wires: [
            { id: 'tr_en1', x1: 17.4, y1: 9, x2: 22.8, y2: 14, width: 0.254, layer: 1 },
            { id: 'tr_en2', x1: 22.8, y1: 14, x2: 22.8, y2: 18, width: 0.254, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: 'USB_DM',
          contactrefs: [
            { element: 'J1', pad: 'D-' },
            { element: 'U1', pad: '7' },
          ],
          wires: [
            { id: 'tr_dm1', x1: 7.4, y1: 19.25, x2: 9.5, y2: 19.25, width: 0.254, layer: 1 },
            { id: 'tr_dm2', x1: 9.5, y1: 19.25, x2: 9.5, y2: 15, width: 0.254, layer: 1 },
            { id: 'tr_dm3', x1: 9.5, y1: 15, x2: 43.5, y2: 9.3, width: 0.254, layer: 16 },
          ],
          vias: [
            { id: 'via_dm1', x: 9.5, y: 15, drill: 0.3, diameter: 0.65, extent: '1-16' },
            { id: 'via_dm2', x: 43.5, y: 9.3, drill: 0.3, diameter: 0.65, extent: '1-16' },
          ],
          polygons: [],
        },
        {
          name: 'USB_DP',
          contactrefs: [
            { element: 'J1', pad: 'D+' },
            { element: 'U1', pad: '8' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'I2C_SDA',
          contactrefs: [
            { element: 'U1', pad: '9' },
            { element: 'R2', pad: '1' },
            { element: 'U2', pad: '3' },
            { element: 'J2', pad: '3' },
          ],
          wires: [
            { id: 'tr_sda1', x1: 32.1, y1: 8.7, x2: 39.5, y2: 9.3, width: 0.254, layer: 1 },
            { id: 'tr_sda2', x1: 39.5, y1: 9.3, x2: 43.27, y2: 6, width: 0.254, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: 'I2C_SCL',
          contactrefs: [
            { element: 'U1', pad: '10' },
            { element: 'R3', pad: '1' },
            { element: 'U2', pad: '4' },
            { element: 'J2', pad: '4' },
          ],
          wires: [
            { id: 'tr_scl1', x1: 32.1, y1: 7.3, x2: 37.5, y2: 9.3, width: 0.254, layer: 1 },
            { id: 'tr_scl2', x1: 37.5, y1: 9.3, x2: 45.81, y2: 6, width: 0.254, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: 'LED_DRV',
          contactrefs: [
            { element: 'U1', pad: '3' },
            { element: 'R4', pad: '2' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'LED_ANODE',
          contactrefs: [
            { element: 'R4', pad: '1' },
            { element: 'D1', pad: 'A' },
          ],
          wires: [{ id: 'tr_la1', x1: 23.2, y1: 12, x2: 23.2, y2: 7, width: 0.254, layer: 1 }],
          vias: [],
          polygons: [],
        },
      ],
      drc: {
        minClearanceMm: 0.2,
        minTraceWidthMm: 0.15,
        minDrillMm: 0.3,
        boardEdgeClearanceMm: 0.5,
      },
    },
  };
}

// ============================================================================
// Sample Project 2: 433 MHz RF Transmitter + 50Ω CPWG PA & Pi-Filter
// Demonstrates: RF 50Ω Microstrip, RF 50Ω CPWG + Automatic GND Via Fence,
//               0-Via Planar RF Constraint, L2 Reference Plane DRC, XTAL Guard Trace
// ============================================================================
export function createRfTransmitterProject(): EagleProject {
  const classes = DEFAULT_NET_CLASSES.map((c) => ({ ...c }));
  // Tune RF classes specifically for 4-layer FR4 (H=0.21mm, εr=4.4, 50Ω)
  const rfMs = classes.find((c) => c.id === 4);
  if (rfMs) {
    rfMs.name = 'RF_50R_Microstrip';
    rfMs.widthMm = 0.38;
    rfMs.targetImpedanceOhm = 50;
    rfMs.substrateEr = 4.4;
    rfMs.substrateHeightMm = 0.21;
    rfMs.maxVias = 0;
    rfMs.rfKeepoutClearanceMm = 0.9;
    rfMs.referenceLayer = 2;
    rfMs.routingLayers = [1];
    rfMs.allowedLayers = 'top';
    rfMs.noRightAngles = true;
  }
  const rfCpwg = classes.find((c) => c.id === 5);
  if (rfCpwg) {
    rfCpwg.name = 'RF_50R_CPWG';
    rfCpwg.widthMm = 0.34;
    rfCpwg.targetImpedanceOhm = 50;
    rfCpwg.substrateEr = 4.4;
    rfCpwg.substrateHeightMm = 0.21;
    rfCpwg.coplanarGapMm = 0.25;
    rfCpwg.maxVias = 0;
    rfCpwg.rfKeepoutClearanceMm = 0.85;
    rfCpwg.referenceLayer = 2;
    rfCpwg.viaFenceEnabled = true;
    rfCpwg.viaFencePitchMm = 2.4;
    rfCpwg.viaFenceOffsetMm = 0.85;
    rfCpwg.viaFenceNet = 'GND';
    rfCpwg.routingLayers = [1];
    rfCpwg.allowedLayers = 'top';
    rfCpwg.noRightAngles = true;
  }
  const xtalCls = classes.find((c) => c.id === 6);
  if (xtalCls) {
    xtalCls.name = 'RF_XTAL_Guard';
    xtalCls.widthMm = 0.254;
    xtalCls.clearanceMm = 0.25;
    xtalCls.viaDrillMm = 0.3;
    xtalCls.viaDiameterMm = 0.65;
    xtalCls.maxVias = 0;
    xtalCls.maxLengthMm = 18;
    xtalCls.analogIsolationMm = 0.45;
    xtalCls.guardTraceEnabled = true;
    xtalCls.guardTraceNet = 'GND';
    xtalCls.guardTraceGapMm = 0.25;
    xtalCls.guardTraceWidthMm = 0.22;
    xtalCls.routingLayers = [1];
    xtalCls.allowedLayers = 'top';
    xtalCls.noRightAngles = true;
  }
  const rfPwr = classes.find((c) => c.id === 7);
  if (rfPwr) {
    rfPwr.name = 'RF_StarPower';
    rfPwr.widthMm = 0.45;
    rfPwr.clearanceMm = 0.25;
    rfPwr.viaDrillMm = 0.3;
    rfPwr.viaDiameterMm = 0.65;
    rfPwr.starGround = true;
    rfPwr.currentCapacityA = 0.5;
    rfPwr.analogIsolationMm = 0.35;
  }

  return {
    id: 'proj_rf_433mhz_tx',
    name: 'RF_433MHz_Transmitter',
    description:
      '433 MHz Sub-GHz RF vysílač (SX1262 + ERA-3SM+ MMIC PA + 50Ω Pi-filtr + SMA). Využívá 50Ω CPWG s automatickým GND Via Fence, 0 prokovů na VF cestě a stíněný 32 MHz krystal.',
    eagleVersion: '9.6.2',
    revision: 1,
    updatedAt: new Date().toISOString(),
    netClasses: classes,
    netRuleOverrides: {
      RF_TX_OUT: { signalName: 'RF_TX_OUT', netClassId: 4 },
      PA_IN: { signalName: 'PA_IN', netClassId: 5 },
      PA_OUT: { signalName: 'PA_OUT', netClassId: 5 },
      PI_MID: { signalName: 'PI_MID', netClassId: 5 },
      RF_ANT_50R: { signalName: 'RF_ANT_50R', netClassId: 5 },
      XTAL_1: { signalName: 'XTAL_1', netClassId: 6 },
      XTAL_2: { signalName: 'XTAL_2', netClassId: 6 },
      VCC_RF: { signalName: 'VCC_RF', netClassId: 7 },
      GND: { signalName: 'GND', netClassId: 7, routingLayers: [2] },
    },
    diffPairs: [],
    schematic: {
      grid: { distance: 2.54, unit: 'mm', display: true, style: 'lines', multiple: 1, altDistance: 1.27 },
      plainWires: [
        { id: 'rff1', x1: -10, y1: -35, x2: 145, y2: -35, width: 0.254, layer: 94 },
        { id: 'rff2', x1: 145, y1: -35, x2: 145, y2: 45, width: 0.254, layer: 94 },
        { id: 'rff3', x1: 145, y1: 45, x2: -10, y2: 45, width: 0.254, layer: 94 },
        { id: 'rff4', x1: -10, y1: 45, x2: -10, y2: -35, width: 0.254, layer: 94 },
      ],
      plainTexts: [
        { id: 'rft1', x: 76, y: -31, size: 2.2, layer: 94, value: '433 MHz RF TRANSMITTER — 50Ω CPWG + PA' },
        { id: 'rft2', x: 76, y: -34, size: 1.4, layer: 94, value: '4L FR4 (H=0.21mm, εr=4.4) | L2 GND REF | VIA FENCE' },
      ],
      parts: [
        { name: 'J2', library: 'connectors', deviceset: 'PINHD-1X4', device: '1X04_2.54MM', value: 'SPI_CTRL' },
        { name: 'VR1', library: 'power-regulators', deviceset: 'AMS1117-3.3', device: 'SOT-223', value: 'AMS1117-3.3' },
        { name: 'C4', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '10uF' },
        { name: 'C5', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '100nF' },
        { name: 'U1', library: 'rf-analog', deviceset: 'RF_TX_IC', device: 'SOIC16-RF', value: 'SX1262_TX' },
        { name: 'Y1', library: 'rf-analog', deviceset: 'XTAL_SMD', device: 'XTAL-3225', value: '32MHz' },
        { name: 'C1', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '100pF' },
        { name: 'U2', library: 'rf-analog', deviceset: 'MMIC_PA', device: 'SOT-89-RF', value: 'ERA-3SM+' },
        { name: 'L2', library: 'rf-analog', deviceset: 'L-EU_0603', device: 'L0603', value: '100nH' },
        { name: 'L1', library: 'rf-analog', deviceset: 'L-EU_0603', device: 'L0603', value: '22nH' },
        { name: 'C2', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '6.8pF' },
        { name: 'C3', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '6.8pF' },
        { name: 'J1', library: 'rf-analog', deviceset: 'SMA_EDGE', device: 'SMA-EDGE-50R', value: 'SMA 50R' },
      ],
      instances: [
        { id: 'rfi_J2', part: 'J2', gate: 'G$1', x: 7.62, y: 10.16, rot: 0 },
        { id: 'rfi_VR1', part: 'VR1', gate: 'G$1', x: 17.78, y: 30.48, rot: 0 },
        { id: 'rfi_C4', part: 'C4', gate: 'G$1', x: 5.08, y: 22.86, rot: 90 },
        { id: 'rfi_C5', part: 'C5', gate: 'G$1', x: 30.48, y: 22.86, rot: 90 },
        { id: 'rfi_U1', part: 'U1', gate: 'G$1', x: 45.72, y: 10.16, rot: 0 },
        { id: 'rfi_Y1', part: 'Y1', gate: 'G$1', x: 71.12, y: -5.08, rot: 0 },
        { id: 'rfi_C1', part: 'C1', gate: 'G$1', x: 71.12, y: 17.78, rot: 0 },
        { id: 'rfi_U2', part: 'U2', gate: 'G$1', x: 88.9, y: 17.78, rot: 0 },
        { id: 'rfi_L2', part: 'L2', gate: 'G$1', x: 96.52, y: 27.94, rot: 90 },
        { id: 'rfi_C2', part: 'C2', gate: 'G$1', x: 104.14, y: 7.62, rot: 90 },
        { id: 'rfi_L1', part: 'L1', gate: 'G$1', x: 111.76, y: 17.78, rot: 0 },
        { id: 'rfi_C3', part: 'C3', gate: 'G$1', x: 119.38, y: 7.62, rot: 90 },
        { id: 'rfi_J1', part: 'J1', gate: 'G$1', x: 132.08, y: 17.78, rot: 0 },
      ],
      nets: [
        {
          name: 'VIN_5V',
          netClass: 1,
          segments: [
            {
              id: 'rfs_vin',
              pinrefs: [
                { part: 'VR1', gate: 'G$1', pin: 'VIN' },
                { part: 'C4', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'rfw_vin1', x1: 5.08, y1: 27.94, x2: 5.08, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'rfw_vin2', x1: 5.08, y1: 33.02, x2: 10.16, y2: 33.02, width: 0.254, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_vin', x: 5.5, y: 33.8, size: 1.4, layer: 95, xref: true }],
            },
          ],
        },
        {
          name: 'VCC_RF',
          netClass: 7,
          segments: [
            {
              id: 'rfs_vcc',
              pinrefs: [
                { part: 'VR1', gate: 'G$1', pin: 'VOUT' },
                { part: 'C5', gate: 'G$1', pin: '2' },
                { part: 'U1', gate: 'G$1', pin: 'VCC_RF' },
                { part: 'L2', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'rfw_vcc1', x1: 25.4, y1: 33.02, x2: 96.52, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'rfw_vcc2', x1: 30.48, y1: 33.02, x2: 30.48, y2: 27.94, width: 0.254, layer: 91 },
                { id: 'rfw_vcc3', x1: 33.02, y1: 33.02, x2: 33.02, y2: 20.32, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'rfj_vcc1', x: 30.48, y: 33.02 },
                { id: 'rfj_vcc2', x: 33.02, y: 33.02 },
              ],
              labels: [{ id: 'rfl_vcc', x: 48, y: 33.8, size: 1.4, layer: 95, xref: true }],
            },
          ],
        },
        {
          name: 'RF_TX_OUT',
          netClass: 4,
          segments: [
            {
              id: 'rfs_txout',
              pinrefs: [
                { part: 'U1', gate: 'G$1', pin: 'RF_OUT' },
                { part: 'C1', gate: 'G$1', pin: '1' },
              ],
              wires: [{ id: 'rfw_txout', x1: 58.42, y1: 17.78, x2: 66.04, y2: 17.78, width: 0.254, layer: 91 }],
              junctions: [],
              labels: [{ id: 'rfl_txout', x: 59, y: 18.6, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'PA_IN',
          netClass: 5,
          segments: [
            {
              id: 'rfs_pain',
              pinrefs: [
                { part: 'C1', gate: 'G$1', pin: '2' },
                { part: 'U2', gate: 'G$1', pin: 'RF_IN' },
              ],
              wires: [{ id: 'rfw_pain', x1: 76.2, y1: 17.78, x2: 81.28, y2: 17.78, width: 0.254, layer: 91 }],
              junctions: [],
              labels: [{ id: 'rfl_pain', x: 76.5, y: 18.6, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'PA_OUT',
          netClass: 5,
          segments: [
            {
              id: 'rfs_paout',
              pinrefs: [
                { part: 'U2', gate: 'G$1', pin: 'RF_OUT' },
                { part: 'L2', gate: 'G$1', pin: '1' },
                { part: 'C2', gate: 'G$1', pin: '2' },
                { part: 'L1', gate: 'G$1', pin: '1' },
              ],
              wires: [
                { id: 'rfw_paout1', x1: 96.52, y1: 17.78, x2: 106.68, y2: 17.78, width: 0.254, layer: 91 },
                { id: 'rfw_paout2', x1: 96.52, y1: 17.78, x2: 96.52, y2: 22.86, width: 0.254, layer: 91 },
                { id: 'rfw_paout3', x1: 104.14, y1: 17.78, x2: 104.14, y2: 12.7, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'rfj_pao1', x: 96.52, y: 17.78 },
                { id: 'rfj_pao2', x: 104.14, y: 17.78 },
              ],
              labels: [{ id: 'rfl_paout', x: 97.5, y: 18.6, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'RF_ANT_50R',
          netClass: 5,
          segments: [
            {
              id: 'rfs_ant',
              pinrefs: [
                { part: 'L1', gate: 'G$1', pin: '2' },
                { part: 'C3', gate: 'G$1', pin: '2' },
                { part: 'J1', gate: 'G$1', pin: 'RF' },
              ],
              wires: [
                { id: 'rfw_ant1', x1: 116.84, y1: 17.78, x2: 127.0, y2: 17.78, width: 0.254, layer: 91 },
                { id: 'rfw_ant2', x1: 119.38, y1: 17.78, x2: 119.38, y2: 12.7, width: 0.254, layer: 91 },
              ],
              junctions: [{ id: 'rfj_ant1', x: 119.38, y: 17.78 }],
              labels: [{ id: 'rfl_ant', x: 118, y: 18.6, size: 1.27, layer: 95 }],
            },
          ],
        },
        {
          name: 'XTAL_1',
          netClass: 6,
          segments: [
            {
              id: 'rfs_x1',
              pinrefs: [
                { part: 'U1', gate: 'G$1', pin: 'XTAL1' },
                { part: 'Y1', gate: 'G$1', pin: '1' },
              ],
              wires: [
                { id: 'rfw_x1a', x1: 58.42, y1: 7.62, x2: 67.31, y2: 7.62, width: 0.1524, layer: 91 },
                { id: 'rfw_x1b', x1: 67.31, y1: 7.62, x2: 67.31, y2: -5.08, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_x1', x: 60, y: 8.2, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'XTAL_2',
          netClass: 6,
          segments: [
            {
              id: 'rfs_x2',
              pinrefs: [
                { part: 'U1', gate: 'G$1', pin: 'XTAL2' },
                { part: 'Y1', gate: 'G$1', pin: '2' },
              ],
              wires: [
                { id: 'rfw_x2a', x1: 58.42, y1: 5.08, x2: 74.93, y2: 5.08, width: 0.1524, layer: 91 },
                { id: 'rfw_x2b', x1: 74.93, y1: 5.08, x2: 74.93, y2: -5.08, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_x2', x: 60, y: 5.6, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'SPI_CS',
          netClass: 0,
          segments: [
            {
              id: 'rfs_cs',
              pinrefs: [
                { part: 'J2', gate: 'G$1', pin: '1' },
                { part: 'U1', gate: 'G$1', pin: 'SPI_CS' },
              ],
              wires: [
                { id: 'rfw_cs1', x1: 2.54, y1: 13.97, x2: 33.02, y2: 15.24, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_cs', x: 16, y: 15.6, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'SPI_SCK',
          netClass: 0,
          segments: [
            {
              id: 'rfs_sck',
              pinrefs: [
                { part: 'J2', gate: 'G$1', pin: '2' },
                { part: 'U1', gate: 'G$1', pin: 'SPI_SCK' },
              ],
              wires: [
                { id: 'rfw_sck1', x1: 2.54, y1: 11.43, x2: 33.02, y2: 12.7, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_sck', x: 16, y: 13.0, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'SPI_MOSI',
          netClass: 0,
          segments: [
            {
              id: 'rfs_mosi',
              pinrefs: [
                { part: 'J2', gate: 'G$1', pin: '3' },
                { part: 'U1', gate: 'G$1', pin: 'SPI_MOSI' },
              ],
              wires: [
                { id: 'rfw_mosi1', x1: 2.54, y1: 8.89, x2: 33.02, y2: 10.16, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_mosi', x: 16, y: 10.5, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'SPI_MISO',
          netClass: 0,
          segments: [
            {
              id: 'rfs_miso',
              pinrefs: [
                { part: 'J2', gate: 'G$1', pin: '4' },
                { part: 'U1', gate: 'G$1', pin: 'SPI_MISO' },
              ],
              wires: [
                { id: 'rfw_miso1', x1: 2.54, y1: 6.35, x2: 33.02, y2: 7.62, width: 0.1524, layer: 91 },
              ],
              junctions: [],
              labels: [{ id: 'rfl_miso', x: 16, y: 7.9, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'GND',
          netClass: 7,
          segments: [
            {
              id: 'rfs_gnd',
              pinrefs: [
                { part: 'VR1', gate: 'G$1', pin: 'GND' },
                { part: 'C4', gate: 'G$1', pin: '1' },
                { part: 'C5', gate: 'G$1', pin: '1' },
                { part: 'U1', gate: 'G$1', pin: 'GND' },
                { part: 'U1', gate: 'G$1', pin: 'RF_GND' },
                { part: 'Y1', gate: 'G$1', pin: 'GND' },
                { part: 'U2', gate: 'G$1', pin: 'GND' },
                { part: 'C2', gate: 'G$1', pin: '1' },
                { part: 'C3', gate: 'G$1', pin: '1' },
                { part: 'J1', gate: 'G$1', pin: 'GND1' },
                { part: 'J1', gate: 'G$1', pin: 'GND2' },
              ],
              wires: [
                { id: 'rfw_g1', x1: 5.08, y1: 17.78, x2: 5.08, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g2', x1: 5.08, y1: -22.86, x2: 127.0, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g3', x1: 17.78, y1: 22.86, x2: 17.78, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g4', x1: 30.48, y1: 17.78, x2: 30.48, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g5', x1: 33.02, y1: 0, x2: 33.02, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g6', x1: 58.42, y1: 0, x2: 58.42, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g7', x1: 71.12, y1: -10.16, x2: 71.12, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g8', x1: 88.9, y1: 12.7, x2: 88.9, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g9', x1: 104.14, y1: 2.54, x2: 104.14, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g10', x1: 119.38, y1: 2.54, x2: 119.38, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'rfw_g11', x1: 127.0, y1: 15.24, x2: 127.0, y2: -22.86, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'rfj_g1', x: 17.78, y: -22.86 },
                { id: 'rfj_g2', x: 30.48, y: -22.86 },
                { id: 'rfj_g3', x: 58.42, y: -22.86 },
                { id: 'rfj_g4', x: 88.9, y: -22.86 },
                { id: 'rfj_g5', x: 104.14, y: -22.86 },
                { id: 'rfj_g6', x: 119.38, y: -22.86 },
              ],
              labels: [{ id: 'rfl_gnd', x: 64, y: -22.1, size: 1.5, layer: 95, xref: true }],
            },
          ],
        },
      ],
    },
    board: {
      grid: { distance: 1.0, unit: 'mm', display: true, style: 'lines', multiple: 1, altDistance: 0.25 },
      widthMm: 64,
      heightMm: 38,
      plainWires: [
        { id: 'rfdim1', x1: 0, y1: 0, x2: 64, y2: 0, width: 0.15, layer: 20 },
        { id: 'rfdim2', x1: 64, y1: 0, x2: 64, y2: 38, width: 0.15, layer: 20 },
        { id: 'rfdim3', x1: 64, y1: 38, x2: 0, y2: 38, width: 0.15, layer: 20 },
        { id: 'rfdim4', x1: 0, y1: 38, x2: 0, y2: 0, width: 0.15, layer: 20 },
      ],
      plainTexts: [
        { id: 'rfbt1', x: 4, y: 2.2, size: 1.3, layer: 21, value: '433 MHz RF TX 50R CPWG' },
        { id: 'rfbt2', x: 44, y: 2.2, size: 1.0, layer: 21, value: 'L2 GND REF' },
      ],
      holes: [
        { id: 'rfmh1', x: 3, y: 3, drill: 2.6 },
        { id: 'rfmh2', x: 61, y: 3, drill: 2.6 },
        { id: 'rfmh3', x: 3, y: 35, drill: 2.6 },
        { id: 'rfmh4', x: 61, y: 35, drill: 2.6 },
      ],
      elements: [
        { id: 'rfel_J2', name: 'J2', library: 'connectors', packageName: '1X04_2.54MM', value: 'SPI_CTRL', x: 6, y: 15.5, rot: 270, mirrored: false },
        { id: 'rfel_VR1', name: 'VR1', library: 'power-regulators', packageName: 'SOT-223', value: 'AMS1117-3.3', x: 14, y: 31, rot: 0, mirrored: false },
        { id: 'rfel_C4', name: 'C4', library: 'rcl', packageName: 'C0603', value: '10uF', x: 8, y: 30, rot: 90, mirrored: false },
        { id: 'rfel_C5', name: 'C5', library: 'rcl', packageName: 'C0603', value: '100nF', x: 22, y: 31, rot: 90, mirrored: false },
        { id: 'rfel_U1', name: 'U1', library: 'rf-analog', packageName: 'SOIC16-RF', value: 'SX1262_TX', x: 20, y: 18, rot: 0, mirrored: false },
        { id: 'rfel_Y1', name: 'Y1', library: 'rf-analog', packageName: 'XTAL-3225', value: '32MHz', x: 28.5, y: 16.73, rot: 0, mirrored: false },
        { id: 'rfel_C1', name: 'C1', library: 'rcl', packageName: 'C0603', value: '100pF', x: 29, y: 22.445, rot: 0, mirrored: false },
        { id: 'rfel_U2', name: 'U2', library: 'rf-analog', packageName: 'SOT-89-RF', value: 'ERA-3SM+', x: 37, y: 24.145, rot: 0, mirrored: false },
        { id: 'rfel_L2', name: 'L2', library: 'rf-analog', packageName: 'L0603', value: '100nH', x: 41.5, y: 28.5, rot: 90, mirrored: false },
        { id: 'rfel_C2', name: 'C2', library: 'rcl', packageName: 'C0603', value: '6.8pF', x: 44.0, y: 17.5, rot: 90, mirrored: false },
        { id: 'rfel_L1', name: 'L1', library: 'rf-analog', packageName: 'L0603', value: '22nH', x: 47.5, y: 22.445, rot: 0, mirrored: false },
        { id: 'rfel_C3', name: 'C3', library: 'rcl', packageName: 'C0603', value: '6.8pF', x: 53.5, y: 17.5, rot: 90, mirrored: false },
        { id: 'rfel_J1', name: 'J1', library: 'rf-analog', packageName: 'SMA-EDGE-50R', value: 'SMA 50R', x: 61.5, y: 22.445, rot: 0, mirrored: false },
      ],
      signals: [
        {
          name: 'VIN_5V',
          contactrefs: [
            { element: 'VR1', pad: '3' },
            { element: 'C4', pad: '2' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'VCC_RF',
          contactrefs: [
            { element: 'VR1', pad: '2' },
            { element: 'C5', pad: '2' },
            { element: 'U1', pad: '1' },
            { element: 'L2', pad: '2' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'RF_TX_OUT',
          contactrefs: [
            { element: 'U1', pad: '16' },
            { element: 'C1', pad: '1' },
          ],
          wires: [
            // Pre-routed 50Ω Microstrip segment (0.38 mm, 0 vias, Layer 1 over L2 GND)
            { id: 'rftr_tx1', x1: 22.7, y1: 22.445, x2: 28.2, y2: 22.445, width: 0.38, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: 'PA_IN',
          contactrefs: [
            { element: 'C1', pad: '2' },
            { element: 'U2', pad: '1' },
          ],
          wires: [
            // Pre-routed 50Ω CPWG segment (0.34 mm, 0 vias)
            { id: 'rftr_pin1', x1: 29.8, y1: 22.445, x2: 35.5, y2: 22.445, width: 0.34, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: 'PA_OUT',
          contactrefs: [
            { element: 'U2', pad: '3' },
            { element: 'L2', pad: '1' },
            { element: 'C2', pad: '2' },
            { element: 'L1', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'RF_ANT_50R',
          contactrefs: [
            { element: 'L1', pad: '2' },
            { element: 'C3', pad: '2' },
            { element: 'J1', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'XTAL_1',
          contactrefs: [
            { element: 'U1', pad: '12' },
            { element: 'Y1', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'XTAL_2',
          contactrefs: [
            { element: 'U1', pad: '11' },
            { element: 'Y1', pad: '3' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'SPI_CS',
          contactrefs: [
            { element: 'J2', pad: '1' },
            { element: 'U1', pad: '5' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'SPI_SCK',
          contactrefs: [
            { element: 'J2', pad: '2' },
            { element: 'U1', pad: '6' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'SPI_MOSI',
          contactrefs: [
            { element: 'J2', pad: '3' },
            { element: 'U1', pad: '7' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'SPI_MISO',
          contactrefs: [
            { element: 'J2', pad: '4' },
            { element: 'U1', pad: '8' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'GND',
          contactrefs: [
            { element: 'VR1', pad: '1' },
            { element: 'C4', pad: '1' },
            { element: 'C5', pad: '1' },
            { element: 'U1', pad: '2' },
            { element: 'U1', pad: '9' },
            { element: 'Y1', pad: '2' },
            { element: 'U2', pad: '2' },
            { element: 'C2', pad: '1' },
            { element: 'C3', pad: '1' },
            { element: 'J1', pad: '2' },
            { element: 'J1', pad: '3' },
          ],
          wires: [],
          vias: [
            // Initial GND stitching vias along pre-routed PA_IN CPWG
            { id: 'rfv_init1', x: 32.5, y: 23.65, drill: 0.3, diameter: 0.6, extent: '1-16', shape: 'round' },
            { id: 'rfv_init2', x: 32.5, y: 21.15, drill: 0.3, diameter: 0.6, extent: '1-16', shape: 'round' },
            { id: 'rfv_init3', x: 59.8, y: 24.6, drill: 0.3, diameter: 0.6, extent: '1-16', shape: 'round' },
            { id: 'rfv_init4', x: 59.8, y: 20.2, drill: 0.3, diameter: 0.6, extent: '1-16', shape: 'round' },
          ],
          polygons: [
            {
              id: 'poly_rf_gnd_l2',
              layer: 2,
              width: 0.254,
              isolate: 0.25,
              vertices: [
                { x: 1, y: 1 },
                { x: 63, y: 1 },
                { x: 63, y: 37 },
                { x: 1, y: 37 },
              ],
            },
            {
              id: 'poly_rf_gnd_l16',
              layer: 16,
              width: 0.254,
              isolate: 0.3,
              vertices: [
                { x: 1, y: 1 },
                { x: 63, y: 1 },
                { x: 63, y: 37 },
                { x: 1, y: 37 },
              ],
            },
          ],
        },
      ],
      drc: {
        minClearanceMm: 0.2,
        minTraceWidthMm: 0.15,
        minDrillMm: 0.3,
        boardEdgeClearanceMm: 0.5,
      },
    },
  };
}

// ============================================================================
// Sample Project 3: Hi-Fi Low-Noise Audio Preamp (Multi-Gate NE5532)
// Demonstrates: Analog Low-Noise Guard Traces (AGND), Star-Ground / Audio PA,
//               Analog Isolation DRC, Max Length Constraint, Multi-Gate INVOKE
// ============================================================================
export function createAnalogPreampProject(): EagleProject {
  const classes = DEFAULT_NET_CLASSES.map((c) => ({ ...c }));
  const anaCls = classes.find((c) => c.id === 6);
  if (anaCls) {
    anaCls.name = 'Audio_HiZ_Guard';
    anaCls.widthMm = 0.254;
    anaCls.clearanceMm = 0.25;
    anaCls.viaDrillMm = 0.3;
    anaCls.viaDiameterMm = 0.65;
    anaCls.maxVias = 0;
    anaCls.maxLengthMm = 28;
    anaCls.analogIsolationMm = 0.55;
    anaCls.guardTraceEnabled = true;
    anaCls.guardTraceNet = 'AGND';
    anaCls.guardTraceGapMm = 0.25;
    anaCls.guardTraceWidthMm = 0.22;
    anaCls.routingLayers = [1];
    anaCls.allowedLayers = 'top';
    anaCls.noRightAngles = true;
  }
  const starCls = classes.find((c) => c.id === 7);
  if (starCls) {
    starCls.name = 'Audio_StarPower';
    starCls.widthMm = 0.5;
    starCls.clearanceMm = 0.25;
    starCls.viaDrillMm = 0.3;
    starCls.viaDiameterMm = 0.65;
    starCls.starGround = true;
    starCls.currentCapacityA = 0.6;
    starCls.analogIsolationMm = 0.35;
  }

  return {
    id: 'proj_hifi_preamp',
    name: 'HiFi_LowNoise_Preamp',
    description:
      'Hi-Fi nízkošumový 2-stupňový předzesilovač s NE5532 (multi-gate A, B, PWR). Demonstruje automatické AGND Guard Trace stínění vysokoimpedančních vstupů, Star-Ground napájení a kontrolu maximální délky zpětné vazby.',
    eagleVersion: '9.6.2',
    revision: 1,
    updatedAt: new Date().toISOString(),
    netClasses: classes,
    netRuleOverrides: {
      AUDIO_IN_HIZ: { signalName: 'AUDIO_IN_HIZ', netClassId: 6 },
      POT_IN: { signalName: 'POT_IN', netClassId: 6 },
      POT_WIPER_HIZ: { signalName: 'POT_WIPER_HIZ', netClassId: 6 },
      STAGE1_FB: {
        signalName: 'STAGE1_FB',
        netClassId: 6,
        guardTraceEnabled: false,
        maxLengthMm: 22,
        analogIsolationMm: 0.35,
      },
      STAGE2_IN: {
        signalName: 'STAGE2_IN',
        netClassId: 6,
        guardTraceEnabled: false,
        maxVias: 2,
        allowedLayers: 'both',
        routingLayers: [1, 16],
        analogIsolationMm: 0.35,
      },
      STAGE2_FB: {
        signalName: 'STAGE2_FB',
        netClassId: 6,
        guardTraceEnabled: false,
        maxLengthMm: 22,
        analogIsolationMm: 0.35,
      },
      AUDIO_OUT: { signalName: 'AUDIO_OUT', netClassId: 7, widthMm: 0.5 },
      AVCC_12V: { signalName: 'AVCC_12V', netClassId: 7 },
      AGND: { signalName: 'AGND', netClassId: 7, analogIsolationMm: 0.25 },
    },
    diffPairs: [],
    schematic: {
      grid: { distance: 2.54, unit: 'mm', display: true, style: 'lines', multiple: 1, altDistance: 1.27 },
      plainWires: [
        { id: 'anf1', x1: -10, y1: -40, x2: 145, y2: -40, width: 0.254, layer: 94 },
        { id: 'anf2', x1: 145, y1: -40, x2: 145, y2: 45, width: 0.254, layer: 94 },
        { id: 'anf3', x1: 145, y1: 45, x2: -10, y2: 45, width: 0.254, layer: 94 },
        { id: 'anf4', x1: -10, y1: 45, x2: -10, y2: -40, width: 0.254, layer: 94 },
      ],
      plainTexts: [
        { id: 'ant1', x: 74, y: -36, size: 2.2, layer: 94, value: 'HI-FI LOW-NOISE PREAMP — NE5532' },
        { id: 'ant2', x: 74, y: -39, size: 1.4, layer: 94, value: 'GUARD TRACE (AGND) | STAR-GROUND | MULTI-GATE IC1' },
      ],
      parts: [
        { name: 'J1', library: 'rf-analog', deviceset: 'RCA_CONN', device: 'RCA-EDGE-2P', value: 'AUDIO_IN' },
        { name: 'C1', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '2.2uF' },
        { name: 'RV1', library: 'rf-analog', deviceset: 'POT_AUDIO', device: 'POT-ALPS-9MM', value: '10k LOG' },
        { name: 'IC1', library: 'rf-analog', deviceset: 'NE5532', device: 'SOIC8-ANALOG', value: 'NE5532' },
        { name: 'R1', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '2.2k' },
        { name: 'R2', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '22k' },
        { name: 'R3', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '2.2k' },
        { name: 'R4', library: 'rcl', deviceset: 'R-EU_0603', device: 'R0603', value: '10k' },
        { name: 'C2', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '10uF' },
        { name: 'J2', library: 'rf-analog', deviceset: 'RCA_CONN', device: 'RCA-EDGE-2P', value: 'AUDIO_OUT' },
        { name: 'J3', library: 'connectors', deviceset: 'PINHD-1X4', device: '1X04_2.54MM', value: 'PWR_IN' },
        { name: 'C4', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '100uF' },
        { name: 'C5', library: 'rcl', deviceset: 'C-EU_0603', device: 'C0603', value: '100nF' },
      ],
      instances: [
        { id: 'ani_J1', part: 'J1', gate: 'G$1', x: 10.16, y: 15.24, rot: 180 },
        { id: 'ani_C1', part: 'C1', gate: 'G$1', x: 25.4, y: 13.97, rot: 0 },
        { id: 'ani_RV1', part: 'RV1', gate: 'G$1', x: 38.1, y: 8.89, rot: 0 },
        { id: 'ani_IC1A', part: 'IC1', gate: 'A', x: 58.42, y: 6.35, rot: 0 },
        { id: 'ani_R1', part: 'R1', gate: 'G$1', x: 48.26, y: -6.35, rot: 90 },
        { id: 'ani_R2', part: 'R2', gate: 'G$1', x: 58.42, y: -3.81, rot: 0 },
        { id: 'ani_IC1B', part: 'IC1', gate: 'B', x: 91.44, y: 6.35, rot: 0 },
        { id: 'ani_R3', part: 'R3', gate: 'G$1', x: 81.28, y: -6.35, rot: 90 },
        { id: 'ani_R4', part: 'R4', gate: 'G$1', x: 91.44, y: -3.81, rot: 0 },
        { id: 'ani_C2', part: 'C2', gate: 'G$1', x: 111.76, y: 6.35, rot: 0 },
        { id: 'ani_J2', part: 'J2', gate: 'G$1', x: 127.0, y: 5.08, rot: 0 },
        { id: 'ani_IC1P', part: 'IC1', gate: 'PWR', x: 58.42, y: 27.94, rot: 0 },
        { id: 'ani_J3', part: 'J3', gate: 'G$1', x: 20.32, y: 30.48, rot: 0 },
        { id: 'ani_C4', part: 'C4', gate: 'G$1', x: 38.1, y: 27.94, rot: 90 },
        { id: 'ani_C5', part: 'C5', gate: 'G$1', x: 48.26, y: 27.94, rot: 90 },
      ],
      nets: [
        {
          name: 'AUDIO_IN_HIZ',
          netClass: 6,
          segments: [
            {
              id: 'ans_in',
              pinrefs: [
                { part: 'J1', gate: 'G$1', pin: 'SIG' },
                { part: 'C1', gate: 'G$1', pin: '1' },
              ],
              wires: [{ id: 'anw_in1', x1: 15.24, y1: 13.97, x2: 20.32, y2: 13.97, width: 0.2, layer: 91 }],
              junctions: [],
              labels: [{ id: 'anl_in', x: 15.5, y: 14.8, size: 1.2, layer: 95 }],
            },
          ],
        },
        {
          name: 'POT_IN',
          netClass: 6,
          segments: [
            {
              id: 'ans_pin',
              pinrefs: [
                { part: 'C1', gate: 'G$1', pin: '2' },
                { part: 'RV1', gate: 'G$1', pin: 'IN' },
              ],
              wires: [{ id: 'anw_pin1', x1: 30.48, y1: 13.97, x2: 38.1, y2: 13.97, width: 0.2, layer: 91 }],
              junctions: [],
              labels: [],
            },
          ],
        },
        {
          name: 'POT_WIPER_HIZ',
          netClass: 6,
          segments: [
            {
              id: 'ans_wip',
              pinrefs: [
                { part: 'RV1', gate: 'G$1', pin: 'WIPER' },
                { part: 'IC1', gate: 'A', pin: 'IN+' },
              ],
              wires: [{ id: 'anw_wip1', x1: 41.91, y1: 8.89, x2: 50.8, y2: 8.89, width: 0.2, layer: 91 }],
              junctions: [],
              labels: [{ id: 'anl_wip', x: 42.5, y: 9.6, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'STAGE1_FB',
          netClass: 6,
          segments: [
            {
              id: 'ans_fb1',
              pinrefs: [
                { part: 'IC1', gate: 'A', pin: 'IN-' },
                { part: 'R1', gate: 'G$1', pin: '2' },
                { part: 'R2', gate: 'G$1', pin: '1' },
              ],
              wires: [
                { id: 'anw_fb1a', x1: 50.8, y1: 3.81, x2: 48.26, y2: 3.81, width: 0.2, layer: 91 },
                { id: 'anw_fb1b', x1: 48.26, y1: 3.81, x2: 48.26, y2: -1.27, width: 0.2, layer: 91 },
                { id: 'anw_fb1c', x1: 48.26, y1: -3.81, x2: 53.34, y2: -3.81, width: 0.2, layer: 91 },
              ],
              junctions: [{ id: 'anj_fb1', x: 48.26, y: -3.81 }],
              labels: [{ id: 'anl_fb1', x: 49, y: -3.2, size: 1.0, layer: 95 }],
            },
          ],
        },
        {
          name: 'STAGE2_IN',
          netClass: 6,
          segments: [
            {
              id: 'ans_s2in',
              pinrefs: [
                { part: 'IC1', gate: 'A', pin: 'OUT' },
                { part: 'R2', gate: 'G$1', pin: '2' },
                { part: 'IC1', gate: 'B', pin: 'IN+' },
              ],
              wires: [
                { id: 'anw_s2a', x1: 66.04, y1: 6.35, x2: 76.2, y2: 6.35, width: 0.2, layer: 91 },
                { id: 'anw_s2b', x1: 76.2, y1: 6.35, x2: 76.2, y2: 8.89, width: 0.2, layer: 91 },
                { id: 'anw_s2c', x1: 76.2, y1: 8.89, x2: 83.82, y2: 8.89, width: 0.2, layer: 91 },
                { id: 'anw_s2d', x1: 66.04, y1: 6.35, x2: 66.04, y2: -3.81, width: 0.2, layer: 91 },
                { id: 'anw_s2e', x1: 66.04, y1: -3.81, x2: 63.5, y2: -3.81, width: 0.2, layer: 91 },
              ],
              junctions: [{ id: 'anj_s2', x: 66.04, y: 6.35 }],
              labels: [{ id: 'anl_s2', x: 68, y: 7.1, size: 1.1, layer: 95 }],
            },
          ],
        },
        {
          name: 'STAGE2_FB',
          netClass: 6,
          segments: [
            {
              id: 'ans_fb2',
              pinrefs: [
                { part: 'IC1', gate: 'B', pin: 'IN-' },
                { part: 'R3', gate: 'G$1', pin: '2' },
                { part: 'R4', gate: 'G$1', pin: '1' },
              ],
              wires: [
                { id: 'anw_fb2a', x1: 83.82, y1: 3.81, x2: 81.28, y2: 3.81, width: 0.2, layer: 91 },
                { id: 'anw_fb2b', x1: 81.28, y1: 3.81, x2: 81.28, y2: -1.27, width: 0.2, layer: 91 },
                { id: 'anw_fb2c', x1: 81.28, y1: -3.81, x2: 86.36, y2: -3.81, width: 0.2, layer: 91 },
              ],
              junctions: [{ id: 'anj_fb2', x: 81.28, y: -3.81 }],
              labels: [{ id: 'anl_fb2', x: 82, y: -3.2, size: 1.0, layer: 95 }],
            },
          ],
        },
        {
          name: 'STAGE2_OUT',
          netClass: 7,
          segments: [
            {
              id: 'ans_s2o',
              pinrefs: [
                { part: 'IC1', gate: 'B', pin: 'OUT' },
                { part: 'R4', gate: 'G$1', pin: '2' },
                { part: 'C2', gate: 'G$1', pin: '1' },
              ],
              wires: [
                { id: 'anw_s2o1', x1: 99.06, y1: 6.35, x2: 106.68, y2: 6.35, width: 0.254, layer: 91 },
                { id: 'anw_s2o2', x1: 99.06, y1: 6.35, x2: 99.06, y2: -3.81, width: 0.254, layer: 91 },
                { id: 'anw_s2o3', x1: 99.06, y1: -3.81, x2: 96.52, y2: -3.81, width: 0.254, layer: 91 },
              ],
              junctions: [{ id: 'anj_s2o', x: 99.06, y: 6.35 }],
              labels: [],
            },
          ],
        },
        {
          name: 'AUDIO_OUT',
          netClass: 7,
          segments: [
            {
              id: 'ans_out',
              pinrefs: [
                { part: 'C2', gate: 'G$1', pin: '2' },
                { part: 'J2', gate: 'G$1', pin: 'SIG' },
              ],
              wires: [{ id: 'anw_out1', x1: 116.84, y1: 6.35, x2: 121.92, y2: 6.35, width: 0.254, layer: 91 }],
              junctions: [],
              labels: [{ id: 'anl_out', x: 117, y: 7.2, size: 1.2, layer: 95 }],
            },
          ],
        },
        {
          name: 'AVCC_12V',
          netClass: 7,
          segments: [
            {
              id: 'ans_avcc',
              pinrefs: [
                { part: 'J3', gate: 'G$1', pin: '1' },
                { part: 'C4', gate: 'G$1', pin: '2' },
                { part: 'C5', gate: 'G$1', pin: '2' },
                { part: 'IC1', gate: 'PWR', pin: 'V+' },
              ],
              wires: [
                { id: 'anw_av1', x1: 15.24, y1: 34.29, x2: 58.42, y2: 34.29, width: 0.254, layer: 91 },
                { id: 'anw_av2', x1: 58.42, y1: 34.29, x2: 58.42, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'anw_av3', x1: 38.1, y1: 34.29, x2: 38.1, y2: 33.02, width: 0.254, layer: 91 },
                { id: 'anw_av4', x1: 48.26, y1: 34.29, x2: 48.26, y2: 33.02, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'anj_av1', x: 38.1, y: 34.29 },
                { id: 'anj_av2', x: 48.26, y: 34.29 },
              ],
              labels: [{ id: 'anl_avcc', x: 24, y: 35.0, size: 1.4, layer: 95, xref: true }],
            },
          ],
        },
        {
          name: 'AGND',
          netClass: 7,
          segments: [
            {
              id: 'ans_agnd',
              pinrefs: [
                { part: 'J1', gate: 'G$1', pin: 'AGND' },
                { part: 'RV1', gate: 'G$1', pin: 'GND' },
                { part: 'R1', gate: 'G$1', pin: '1' },
                { part: 'R3', gate: 'G$1', pin: '1' },
                { part: 'J2', gate: 'G$1', pin: 'AGND' },
                { part: 'J3', gate: 'G$1', pin: '2' },
                { part: 'C4', gate: 'G$1', pin: '1' },
                { part: 'C5', gate: 'G$1', pin: '1' },
                { part: 'IC1', gate: 'PWR', pin: 'V-' },
              ],
              wires: [
                { id: 'anw_ag1', x1: 15.24, y1: 16.51, x2: 15.24, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'anw_ag2', x1: 15.24, y1: -22.86, x2: 121.92, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'anw_ag3', x1: 38.1, y1: 3.81, x2: 38.1, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'anw_ag4', x1: 48.26, y1: -11.43, x2: 48.26, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'anw_ag5', x1: 81.28, y1: -11.43, x2: 81.28, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'anw_ag6', x1: 121.92, y1: 3.81, x2: 121.92, y2: -22.86, width: 0.254, layer: 91 },
                { id: 'anw_ag7', x1: 38.1, y1: 22.86, x2: 58.42, y2: 22.86, width: 0.254, layer: 91 },
              ],
              junctions: [
                { id: 'anj_ag1', x: 38.1, y: -22.86 },
                { id: 'anj_ag2', x: 48.26, y: -22.86 },
                { id: 'anj_ag3', x: 81.28, y: -22.86 },
              ],
              labels: [{ id: 'anl_agnd', x: 60, y: -22.1, size: 1.5, layer: 95, xref: true }],
            },
          ],
        },
      ],
    },
    board: {
      grid: { distance: 1.0, unit: 'mm', display: true, style: 'lines', multiple: 1, altDistance: 0.25 },
      widthMm: 64,
      heightMm: 40,
      plainWires: [
        { id: 'andim1', x1: 0, y1: 0, x2: 64, y2: 0, width: 0.15, layer: 20 },
        { id: 'andim2', x1: 64, y1: 0, x2: 64, y2: 40, width: 0.15, layer: 20 },
        { id: 'andim3', x1: 64, y1: 40, x2: 0, y2: 40, width: 0.15, layer: 20 },
        { id: 'andim4', x1: 0, y1: 40, x2: 0, y2: 0, width: 0.15, layer: 20 },
      ],
      plainTexts: [
        { id: 'anbt1', x: 4, y: 2.2, size: 1.3, layer: 21, value: 'HI-FI LOW-NOISE PREAMP NE5532' },
        { id: 'anbt2', x: 44, y: 2.2, size: 1.0, layer: 21, value: 'STAR-AGND + GUARD' },
      ],
      holes: [
        { id: 'anmh1', x: 3, y: 3, drill: 2.6 },
        { id: 'anmh2', x: 61, y: 3, drill: 2.6 },
        { id: 'anmh3', x: 3, y: 37, drill: 2.6 },
        { id: 'anmh4', x: 61, y: 37, drill: 2.6 },
      ],
      elements: [
        { id: 'anel_J1', name: 'J1', library: 'rf-analog', packageName: 'RCA-EDGE-2P', value: 'AUDIO_IN', x: 6, y: 15.5, rot: 0, mirrored: false },
        { id: 'anel_C1', name: 'C1', library: 'rcl', packageName: 'C0603', value: '2.2uF', x: 13.5, y: 17.3, rot: 0, mirrored: false },
        { id: 'anel_RV1', name: 'RV1', library: 'rf-analog', packageName: 'POT-ALPS-9MM', value: '10k LOG', x: 21, y: 14.0, rot: 0, mirrored: false },
        { id: 'anel_IC1', name: 'IC1', library: 'rf-analog', packageName: 'SOIC8-ANALOG', value: 'NE5532', x: 35, y: 20, rot: 0, mirrored: false },
        { id: 'anel_R1', name: 'R1', library: 'rcl', packageName: 'R0603', value: '2.2k', x: 22.5, y: 22.7, rot: 0, mirrored: false },
        { id: 'anel_R2', name: 'R2', library: 'rcl', packageName: 'R0603', value: '22k', x: 27.5, y: 23.5, rot: 90, mirrored: false },
        { id: 'anel_R3', name: 'R3', library: 'rcl', packageName: 'R0603', value: '2.2k', x: 43.0, y: 15.0, rot: 90, mirrored: false },
        { id: 'anel_R4', name: 'R4', library: 'rcl', packageName: 'R0603', value: '10k', x: 43.0, y: 20.0, rot: 90, mirrored: false },
        { id: 'anel_C2', name: 'C2', library: 'rcl', packageName: 'C0603', value: '10uF', x: 49.5, y: 20.8, rot: 0, mirrored: false },
        { id: 'anel_J2', name: 'J2', library: 'rf-analog', packageName: 'RCA-EDGE-2P', value: 'AUDIO_OUT', x: 58, y: 19.0, rot: 0, mirrored: false },
        { id: 'anel_J3', name: 'J3', library: 'connectors', packageName: '1X04_2.54MM', value: 'PWR_IN', x: 22, y: 34, rot: 0, mirrored: false },
        { id: 'anel_C4', name: 'C4', library: 'rcl', packageName: 'C0603', value: '100uF', x: 31, y: 34, rot: 90, mirrored: false },
        { id: 'anel_C5', name: 'C5', library: 'rcl', packageName: 'C0603', value: '100nF', x: 37.6, y: 30, rot: 90, mirrored: false },
      ],
      signals: [
        {
          name: 'AUDIO_IN_HIZ',
          contactrefs: [
            { element: 'J1', pad: '1' },
            { element: 'C1', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'POT_IN',
          contactrefs: [
            { element: 'C1', pad: '2' },
            { element: 'RV1', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'POT_WIPER_HIZ',
          contactrefs: [
            { element: 'RV1', pad: '2' },
            { element: 'IC1', pad: '3' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'STAGE1_FB',
          contactrefs: [
            { element: 'IC1', pad: '2' },
            { element: 'R1', pad: '2' },
            { element: 'R2', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'STAGE2_IN',
          contactrefs: [
            { element: 'IC1', pad: '1' },
            { element: 'R2', pad: '2' },
            { element: 'IC1', pad: '5' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'STAGE2_FB',
          contactrefs: [
            { element: 'IC1', pad: '6' },
            { element: 'R3', pad: '2' },
            { element: 'R4', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'STAGE2_OUT',
          contactrefs: [
            { element: 'IC1', pad: '7' },
            { element: 'R4', pad: '2' },
            { element: 'C2', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'AUDIO_OUT',
          contactrefs: [
            { element: 'C2', pad: '2' },
            { element: 'J2', pad: '1' },
          ],
          wires: [],
          vias: [],
          polygons: [],
        },
        {
          name: 'AVCC_12V',
          contactrefs: [
            { element: 'J3', pad: '1' },
            { element: 'C4', pad: '2' },
            { element: 'C5', pad: '2' },
            { element: 'IC1', pad: '8' },
          ],
          wires: [
            { id: 'antr_vcc1', x1: 18.19, y1: 34, x2: 19.8, y2: 36.2, width: 0.5, layer: 1 },
            { id: 'antr_vcc2', x1: 19.8, y1: 36.2, x2: 29.6, y2: 36.2, width: 0.5, layer: 1 },
            { id: 'antr_vcc3', x1: 29.6, y1: 36.2, x2: 31, y2: 34.8, width: 0.5, layer: 1 },
            { id: 'antr_vcc4', x1: 31, y1: 34.8, x2: 34.8, y2: 34.8, width: 0.5, layer: 1 },
            { id: 'antr_vcc5', x1: 34.8, y1: 34.8, x2: 37.6, y2: 32.0, width: 0.5, layer: 1 },
            { id: 'antr_vcc6', x1: 37.6, y1: 32.0, x2: 37.6, y2: 30.8, width: 0.5, layer: 1 },
          ],
          vias: [],
          polygons: [],
        },
        {
          name: 'AGND',
          contactrefs: [
            { element: 'J1', pad: '2' },
            { element: 'RV1', pad: '3' },
            { element: 'R1', pad: '1' },
            { element: 'R3', pad: '1' },
            { element: 'J2', pad: '2' },
            { element: 'J3', pad: '2' },
            { element: 'C4', pad: '1' },
            { element: 'C5', pad: '1' },
            { element: 'IC1', pad: '4' },
          ],
          wires: [],
          vias: [
            { id: 'anv_star', x: 35, y: 12, drill: 0.35, diameter: 0.75, extent: '1-16', shape: 'round' },
          ],
          polygons: [
            {
              id: 'poly_agnd_bot',
              layer: 16,
              width: 0.254,
              isolate: 0.35,
              vertices: [
                { x: 1, y: 1 },
                { x: 63, y: 1 },
                { x: 63, y: 39 },
                { x: 1, y: 39 },
              ],
            },
          ],
        },
      ],
      drc: {
        minClearanceMm: 0.2,
        minTraceWidthMm: 0.15,
        minDrillMm: 0.3,
        boardEdgeClearanceMm: 0.5,
      },
    },
  };
}

export interface SampleProjectTemplate {
  id: string;
  name: string;
  category: 'RF / VF' | 'Analog / Audio' | 'IoT / Digital';
  badgeColor: string;
  description: string;
  highlights: string[];
  create: () => EagleProject;
}

export const SAMPLE_PROJECT_TEMPLATES: SampleProjectTemplate[] = [
  {
    id: 'proj_rf_433mhz_tx',
    name: 'RF_433MHz_Transmitter',
    category: 'RF / VF',
    badgeColor: 'bg-rose-950/70 border-rose-500/60 text-rose-200',
    description:
      '433 MHz vysílač (SX1262 + ERA-3SM+ MMIC PA + 50 Ω Pi-filtr + SMA). Přednastavený 50 Ω CPWG vlnovod s Via Fence, 0 prokovy na VF cestě a stíněným 32 MHz krystalem.',
    highlights: ['50Ω CPWG + Via Fence', '50Ω Microstrip', 'Max 0 Via na RF', 'L2 GND Reference Plane', 'XTAL Guard Trace'],
    create: createRfTransmitterProject,
  },
  {
    id: 'proj_hifi_preamp',
    name: 'HiFi_LowNoise_Preamp',
    category: 'Analog / Audio',
    badgeColor: 'bg-violet-950/70 border-violet-500/60 text-violet-200',
    description:
      'Nízkošumový 2-stupňový předzesilovač s multi-gate NE5532 (bloky A, B, PWR). Využívá automatický AGND Guard Trace pro Hi-Z vstupy, Star-Ground napájení a max délku zpětné vazby.',
    highlights: ['AGND Guard Trace', 'Star-Ground (1.0 A)', 'Analog Izolace ≥ 1.0 mm', 'Max délka FB ≤ 18 mm', 'Multi-gate NE5532'],
    create: createAnalogPreampProject,
  },
  {
    id: 'proj_esp32_sensor_node',
    name: 'ESP32-S3_SensorNode',
    category: 'IoT / Digital',
    badgeColor: 'bg-sky-950/70 border-sky-500/60 text-sky-200',
    description:
      'Kompaktní 2-vrstvá IoT senzorová deska s ESP32-S3, USB-C (90 Ω diferenciální pár USB_DP/DM), 3.3 V LDO, BME280 a stavovou LED.',
    highlights: ['USB 90Ω Diff Pair', 'VBUS Power 0.5 mm', 'I2C + BME280', 'Bottom GND Polygon'],
    create: createSampleProject,
  },
];

