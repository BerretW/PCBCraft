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
