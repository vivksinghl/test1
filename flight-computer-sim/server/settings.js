// Every value that can be changed while simulating. The emulator holds the same
// keys and defaults (engine/models/00_World.cs); a test keeps the two in step.
//
// effect: 'live'  - applies at the next simulated millisecond
//         'power' - applies at the next power cycle
const s = (key, group, label, def, extra = {}) => ({ key, group, label, default: def, effect: 'live', ...extra });
const num = (min, max, step, unit) => ({ type: 'number', min, max, step, unit });
const on = (off = 'Off', yes = 'On') => ({ type: 'toggle', min: 0, max: 1, step: 1, labels: [off, yes] });

export const SETTINGS = [
  s('pose.pitch', 'pose', 'Pitch', 0, { ...num(-90, 90, 1, '°'), help: 'Nose up is positive' }),
  s('pose.roll', 'pose', 'Roll', 0, { ...num(-180, 180, 1, '°'), help: 'Right side down is positive' }),
  s('pose.yaw', 'pose', 'Yaw', 0, { ...num(-180, 180, 1, '°'), help: 'Counter-clockwise from above is positive' }),
  s('pose.x', 'pose', 'East', 0, num(-1e5, 1e5, 1, 'm')),
  s('pose.y', 'pose', 'North', 0, num(-1e5, 1e5, 1, 'm')),
  s('pose.z', 'pose', 'Altitude', 0, { ...num(-500, 9000, 1, 'm'), help: 'Relative to the reference pressure' }),
  s('velocity.x', 'motion', 'East velocity', 0, num(-50, 50, 1, 'm/s')),
  s('velocity.y', 'motion', 'North velocity', 0, num(-50, 50, 1, 'm/s')),
  s('velocity.z', 'motion', 'Climb rate', 0, num(-50, 50, 1, 'm/s')),
  s('motion.max_speed', 'motion', 'Top speed', 20, num(0.1, 100, 1, 'm/s')),
  s('motion.max_accel', 'motion', 'Top acceleration', 10, num(0.1, 100, 1, 'm/s²')),
  s('motion.max_rate', 'motion', 'Top turn rate', 90, num(1, 1000, 10, '°/s')),
  s('motion.max_angular_accel', 'motion', 'Top turn acceleration', 720, num(10, 20000, 10, '°/s²')),

  s('env.temperature', 'environment', 'Temperature', 25, num(-40, 85, 1, '°C')),
  s('env.reference_pressure', 'environment', 'Reference pressure', 1013.25, { ...num(870, 1085, 0.25, 'hPa'), help: 'Pressure at altitude 0' }),
  s('env.gravity', 'environment', 'Gravity', 9.80665, num(0, 25, 0.01, 'm/s²')),
  s('env.pressure_override', 'environment', 'Pressure override', 0, { ...on(), help: 'Test input: ignores altitude' }),
  s('env.pressure_value', 'environment', 'Override pressure', 1013.25, { ...num(300, 1100, 1, 'hPa'), requires: 'env.pressure_override' }),
  s('env.latitude', 'environment', 'Start latitude', 28.5721, num(-85, 85, 0.0001, '°')),
  s('env.longitude', 'environment', 'Start longitude', -80.648, num(-180, 180, 0.0001, '°')),
  s('env.ground_elevation', 'environment', 'Ground elevation', 3, { ...num(-400, 6000, 1, 'm'), help: 'Added to altitude in GPS sentences' }),
  s('noise.enabled', 'environment', 'Sensor noise', 0, { ...on(), help: 'Datasheet-sized noise on the IMU and barometer' }),
  s('noise.seed', 'environment', 'Noise seed', 1, { ...num(0, 1e6, 1, ''), effect: 'power', requires: 'noise.enabled' }),

  s('board.button', 'stm32', 'B1 user button', 0, { ...on('Released', 'Pressed'), help: 'PC13, low when pressed' }),
  s('i2c.fault', 'stm32', 'I2C1 bus fault', 0, { type: 'choice', min: 0, max: 3, step: 1, fault: true, labels: ['None', 'Every address NACKs', 'SDA stuck low', 'Bus error (BERR)'] }),

  s('mpu6050.ad0', 'mpu6050', 'AD0 strap', 0, { ...on('Low, 0x68', 'High, 0x69'), rebuild: 'Firmware must use the same address: MPU6050_ADDRESS in board_config.h' }),
  s('mpu6050.power', 'mpu6050', 'Power', 1, on()),
  s('mpu6050.connected', 'mpu6050', 'Connection', 1, { ...on('Disconnected', 'Connected'), fault: true, normal: 1 }),
  s('mpu6050.stuck', 'mpu6050', 'Readings', 0, { ...on('Updating', 'Stuck'), fault: true }),
  s('mpu6050.gyro_bias_x', 'mpu6050', 'Gyro bias X', 0, { ...num(-20, 20, 0.1, '°/s'), help: 'Datasheet zero-rate tolerance is ±20 °/s' }),
  s('mpu6050.gyro_bias_y', 'mpu6050', 'Gyro bias Y', 0, num(-20, 20, 0.1, '°/s')),
  s('mpu6050.gyro_bias_z', 'mpu6050', 'Gyro bias Z', 0, num(-20, 20, 0.1, '°/s')),

  s('bmp280.sdo', 'bmp280', 'SDO strap', 0, { ...on('Low, 0x76', 'High, 0x77'), rebuild: 'Firmware must use the same address: BMP280_ADDRESS in board_config.h' }),
  s('bmp280.power', 'bmp280', 'Power', 1, on()),
  s('bmp280.connected', 'bmp280', 'Connection', 1, { ...on('Disconnected', 'Connected'), fault: true, normal: 1 }),
  s('bmp280.stuck', 'bmp280', 'Readings', 0, { ...on('Updating', 'Stuck'), fault: true }),
  s('bmp280.raw_override', 'bmp280', 'Raw count override', 0, { ...on(), help: 'Test input: defaults are the datasheet example' }),
  s('bmp280.raw_temperature', 'bmp280', 'Raw temperature', 519888, { ...num(0, 1048575, 1, ''), requires: 'bmp280.raw_override' }),
  s('bmp280.raw_pressure', 'bmp280', 'Raw pressure', 415148, { ...num(0, 1048575, 1, ''), requires: 'bmp280.raw_override' }),

  s('gps.signal', 'gps', 'Satellite signal', 1, { ...on('Lost', 'Available'), fault: true, normal: 1 }),
  s('gps.reacquire_time', 'gps', 'Time to regain fix', 2, num(0, 60, 1, 's')),
  s('gps.baud', 'gps', 'Module baud rate', 9600, { type: 'choice', values: [4800, 9600, 19200, 38400, 57600, 115200], min: 4800, max: 115200, step: 1, rebuild: 'Firmware must use the same rate: GPS_BAUD in board_config.h' }),
  s('gps.power', 'gps', 'Power', 1, on()),
  s('gps.connected', 'gps', 'Connection', 1, { ...on('Disconnected', 'Connected'), fault: true, normal: 1 }),

  s('sd.connected', 'sd', 'Card', 1, { ...on('Removed', 'Inserted'), fault: true, normal: 1 }),
  s('sd.write_fail', 'sd', 'Writes', 0, { ...on('Succeed', 'Fail'), fault: true }),
  s('sd.write_busy_us', 'sd', 'Write time per block', 800, num(0, 250000, 100, 'µs')),
  s('sd.power', 'sd', 'Module power', 1, on()),

  s('servo.power', 'servo', '5 V supply', 1, on()),
  s('servo.connected', 'servo', 'Signal wire', 1, { ...on('Disconnected', 'Connected'), fault: true, normal: 1 }),
  s('servo.min_us', 'servo', 'Pulse at 0°', 500, num(300, 1400, 10, 'µs')),
  s('servo.max_us', 'servo', 'Pulse at 180°', 2500, num(1600, 2800, 10, 'µs')),
  s('servo.speed', 'servo', 'Speed', 600, { ...num(10, 2000, 10, '°/s'), help: 'SG90 at 4.8 V: 0.1 s per 60°' }),
];

export const BY_KEY = new Map(SETTINGS.map((x) => [x.key, x]));
export const DEFAULTS = Object.fromEntries(SETTINGS.map((x) => [x.key, x.default]));

/** Returns a clean copy or throws an Error that names the first invalid entry. */
export function validate(values) {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) throw new Error('Settings must be an object');
  const clean = {};
  for (const [key, value] of Object.entries(values)) {
    const d = BY_KEY.get(key);
    if (!d) throw new Error(`Unknown setting: ${key}`);
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${d.label} must be a number`);
    if (value < d.min || value > d.max) throw new Error(`${d.label} must be between ${d.min} and ${d.max}${d.unit ? ` ${d.unit}` : ''}`);
    if ((d.type === 'toggle' || (d.type === 'choice' && !d.values)) && !Number.isInteger(value)) throw new Error(`${d.label} must be a whole number`);
    if (d.values && !d.values.includes(value)) throw new Error(`${d.label} must be one of ${d.values.join(', ')}`);
    clean[key] = value;
  }
  return clean;
}

export const SCENARIOS = [
  { id: 'stationary', name: 'Stationary', description: 'Level and still for 10 s', duration: 10, settings: {}, steps: [] },
  { id: 'tilt', name: 'Tilt and return', description: 'Nose up 25°, back, nose down 25°, back', duration: 14, settings: {},
    steps: [{ t: 2, set: { 'pose.pitch': 25 } }, { t: 5, set: { 'pose.pitch': 0 } }, { t: 8, set: { 'pose.pitch': -25 } }, { t: 11, set: { 'pose.pitch': 0 } }] },
  { id: 'flight', name: 'Ascent and descent', description: 'Climb to 120 m with a nose-up tilt, then return', duration: 32, settings: {},
    steps: [{ t: 2, set: { 'pose.z': 120, 'pose.pitch': 15 } }, { t: 14, set: { 'pose.pitch': 0 } }, { t: 17, set: { 'pose.z': 0, 'pose.pitch': -10 } }, { t: 29, set: { 'pose.pitch': 0 } }] },
  { id: 'gps-loss', name: 'GPS loss and recovery', description: 'Moves east, loses the signal at 4 s, regains it at 9 s', duration: 16, settings: { 'velocity.x': 5 },
    steps: [{ t: 4, set: { 'gps.signal': 0 } }, { t: 9, set: { 'gps.signal': 1 } }, { t: 14, set: { 'velocity.x': 0 } }] },
];
