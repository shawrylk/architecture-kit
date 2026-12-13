// Adds plain functions to a class prototype with the same property descriptor a class method has.
export function defineStorageMethods(target: { prototype: object }, methods: object): void {
  for (const key of Object.keys(methods)) {
    if (Object.prototype.hasOwnProperty.call(target.prototype, key)) throw new Error("Storage method " + key + " is defined twice");
    const value = (methods as Record<string, unknown>)[key];
    Object.defineProperty(target.prototype, key, { value, writable: true, enumerable: false, configurable: true });
  }
}
