// Checks hardware.yaml: pin conflicts, alternate functions, addresses, and that
// it still describes the wiring the emulator implements.
import YAML from 'yaml';

// Alternate functions used here, from the STM32L476 datasheet (DS10198, table 17).
const ALTERNATE = {
  PB8: { 4: 'I2C1_SCL' }, PB9: { 4: 'I2C1_SDA' }, PB6: { 4: 'I2C1_SCL', 7: 'USART1_TX' }, PB7: { 4: 'I2C1_SDA', 7: 'USART1_RX' },
  PA9: { 7: 'USART1_TX' }, PA10: { 7: 'USART1_RX' }, PA2: { 7: 'USART2_TX' }, PA3: { 7: 'USART2_RX' },
  PB13: { 5: 'SPI2_SCK' }, PB14: { 5: 'SPI2_MISO' }, PB15: { 5: 'SPI2_MOSI' }, PC7: { 2: 'TIM3_CH2' }, PA6: { 2: 'TIM3_CH1' }, PC6: { 2: 'TIM3_CH1' },
};
const WIRED = {
  mpu6050: { bus: 'I2C1', SCL: 'PB8', SDA: 'PB9' }, bmp280: { bus: 'I2C1', SCL: 'PB8', SDA: 'PB9' },
  gps: { bus: 'USART1', TX: 'PA9', RX: 'PA10' }, sd: { bus: 'SPI2', SCK: 'PB13', MISO: 'PB14', MOSI: 'PB15', CS: 'PB12' },
  servo: { bus: 'TIM3', PWM: 'PC7' }, console: { bus: 'USART2', TX: 'PA2', RX: 'PA3' },
};

export function checkManifest(text) {
  let doc;
  try { doc = YAML.parse(text); } catch (e) { return [`hardware.yaml is not valid YAML: ${e.message.split('\n')[0]}`]; }
  const problems = [];
  const components = Array.isArray(doc?.components) ? doc.components : [];
  if (!components.length) return ['hardware.yaml lists no components'];
  const nets = new Map();
  const addresses = new Map();
  for (const strap of doc.board?.straps ?? []) if (strap.pin) nets.set(strap.pin, `board ${strap.name}`);
  for (const c of components) {
    const bus = c.interface?.bus;
    const wired = WIRED[c.id];
    if (!wired) { problems.push(`${c.id}: this component is not simulated`); continue; }
    if (bus !== wired.bus) problems.push(`${c.id}: the simulator connects it to ${wired.bus}, not ${bus}`);
    for (const [signal, pin] of Object.entries(c.pins ?? {})) {
      const net = `${bus} ${signal}`;
      const used = nets.get(pin.mcu);
      if (used && used !== net) problems.push(`${c.id}: ${pin.mcu} is already used by ${used}`);
      nets.set(pin.mcu, net);
      if (pin.af !== 'gpio') {
        const name = ALTERNATE[pin.mcu]?.[pin.af];
        const wanted = signal === 'PWM' ? `${bus}_CH${c.interface.channel}` : `${bus}_${signal}`;
        if (name !== wanted) problems.push(`${c.id}: ${pin.mcu} alternate function ${pin.af} is not ${wanted}`);
      }
      if (wired[signal] && wired[signal] !== pin.mcu) problems.push(`${c.id}: the simulator wires ${signal} to ${wired[signal]}, not ${pin.mcu}`);
    }
    const address = c.interface?.address;
    if (address !== undefined) {
      if (!Number.isInteger(address) || address < 0x08 || address > 0x77) problems.push(`${c.id}: ${address} is not a valid 7-bit I2C address`);
      const key = `${bus}:${address}`;
      if (addresses.has(key)) problems.push(`${c.id}: address 0x${address.toString(16)} is already used by ${addresses.get(key)}`);
      addresses.set(key, c.id);
    }
  }
  return problems;
}
