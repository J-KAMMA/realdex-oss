// ../node_modules/ethers/lib.esm/_version.js
var version = "6.17.0";

// ../node_modules/ethers/lib.esm/utils/properties.js
function checkType(value, type, name) {
  const types = type.split("|").map((t) => t.trim());
  for (let i = 0; i < types.length; i++) {
    switch (type) {
      case "any":
        return;
      case "bigint":
      case "boolean":
      case "number":
      case "string":
        if (typeof value === type) {
          return;
        }
    }
  }
  const error = new Error(`invalid value for type ${type}`);
  error.code = "INVALID_ARGUMENT";
  error.argument = `value.${name}`;
  error.value = value;
  throw error;
}
function defineProperties(target, values, types) {
  for (let key in values) {
    let value = values[key];
    const type = types ? types[key] : null;
    if (type) {
      checkType(value, type, key);
    }
    Object.defineProperty(target, key, { enumerable: true, value, writable: false });
  }
}

// ../node_modules/ethers/lib.esm/utils/errors.js
function stringify(value, seen) {
  if (value == null) {
    return "null";
  }
  if (seen == null) {
    seen = /* @__PURE__ */ new Set();
  }
  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
  }
  if (Array.isArray(value)) {
    return "[ " + value.map((v) => stringify(v, seen)).join(", ") + " ]";
  }
  if (value instanceof Uint8Array) {
    const HEX2 = "0123456789abcdef";
    let result = "0x";
    for (let i = 0; i < value.length; i++) {
      result += HEX2[value[i] >> 4];
      result += HEX2[value[i] & 15];
    }
    return result;
  }
  if (typeof value === "object" && typeof value.toJSON === "function") {
    return stringify(value.toJSON(), seen);
  }
  switch (typeof value) {
    case "boolean":
    case "number":
    case "symbol":
      return value.toString();
    case "bigint":
      return BigInt(value).toString();
    case "string":
      return JSON.stringify(value);
    case "object": {
      const keys = Object.keys(value);
      keys.sort();
      return "{ " + keys.map((k) => `${stringify(k, seen)}: ${stringify(value[k], seen)}`).join(", ") + " }";
    }
  }
  return `[ COULD NOT SERIALIZE ]`;
}
function isError(error, code) {
  return error && error.code === code;
}
function makeError(message, code, info) {
  let shortMessage = message;
  {
    const details = [];
    if (info) {
      if ("message" in info || "code" in info || "name" in info) {
        throw new Error(`value will overwrite populated values: ${stringify(info)}`);
      }
      for (const key in info) {
        if (key === "shortMessage") {
          continue;
        }
        const value = info[key];
        details.push(key + "=" + stringify(value));
      }
    }
    details.push(`code=${code}`);
    details.push(`version=${version}`);
    if (details.length) {
      message += " (" + details.join(", ") + ")";
    }
  }
  let error;
  switch (code) {
    case "INVALID_ARGUMENT":
      error = new TypeError(message);
      break;
    case "NUMERIC_FAULT":
    case "BUFFER_OVERRUN":
      error = new RangeError(message);
      break;
    default:
      error = new Error(message);
  }
  defineProperties(error, { code });
  if (info) {
    Object.assign(error, info);
  }
  if (error.shortMessage == null) {
    defineProperties(error, { shortMessage });
  }
  return error;
}
function assert(check, message, code, info) {
  if (!check) {
    throw makeError(message, code, info);
  }
}
function assertArgument(check, message, name, value) {
  assert(check, message, "INVALID_ARGUMENT", { argument: name, value });
}
function assertArgumentCount(count, expectedCount, message) {
  if (message == null) {
    message = "";
  }
  if (message) {
    message = ": " + message;
  }
  assert(count >= expectedCount, "missing argument" + message, "MISSING_ARGUMENT", {
    count,
    expectedCount
  });
  assert(count <= expectedCount, "too many arguments" + message, "UNEXPECTED_ARGUMENT", {
    count,
    expectedCount
  });
}
var _normalizeForms = ["NFD", "NFC", "NFKD", "NFKC"].reduce((accum, form) => {
  try {
    if ("test".normalize(form) !== "test") {
      throw new Error("bad");
    }
    ;
    if (form === "NFD") {
      const check = String.fromCharCode(233).normalize("NFD");
      const expected = String.fromCharCode(101, 769);
      if (check !== expected) {
        throw new Error("broken");
      }
    }
    accum.push(form);
  } catch (error) {
  }
  return accum;
}, []);
function assertNormalize(form) {
  assert(_normalizeForms.indexOf(form) >= 0, "platform missing String.prototype.normalize", "UNSUPPORTED_OPERATION", {
    operation: "String.prototype.normalize",
    info: { form }
  });
}
function assertPrivate(givenGuard, guard, className) {
  if (className == null) {
    className = "";
  }
  if (givenGuard !== guard) {
    let method = className, operation = "new";
    if (className) {
      method += ".";
      operation += " " + className;
    }
    assert(false, `private constructor; use ${method}from* methods`, "UNSUPPORTED_OPERATION", {
      operation
    });
  }
}

// ../node_modules/ethers/lib.esm/utils/data.js
function _getBytes(value, name, copy) {
  if (value instanceof Uint8Array) {
    if (copy) {
      return new Uint8Array(value);
    }
    return value;
  }
  if (typeof value === "string" && value.length % 2 === 0 && value.match(/^0x[0-9a-f]*$/i)) {
    const result = new Uint8Array((value.length - 2) / 2);
    let offset = 2;
    for (let i = 0; i < result.length; i++) {
      result[i] = parseInt(value.substring(offset, offset + 2), 16);
      offset += 2;
    }
    return result;
  }
  assertArgument(false, "invalid BytesLike value", name || "value", value);
}
function getBytes(value, name) {
  return _getBytes(value, name, false);
}
function getBytesCopy(value, name) {
  return _getBytes(value, name, true);
}
function isHexString(value, length) {
  if (typeof value !== "string" || !value.match(/^0x[0-9A-Fa-f]*$/)) {
    return false;
  }
  if (typeof length === "number" && value.length !== 2 + 2 * length) {
    return false;
  }
  if (length === true && value.length % 2 !== 0) {
    return false;
  }
  return true;
}
var HexCharacters = "0123456789abcdef";
function hexlify(data) {
  const bytes2 = getBytes(data);
  let result = "0x";
  for (let i = 0; i < bytes2.length; i++) {
    const v = bytes2[i];
    result += HexCharacters[(v & 240) >> 4] + HexCharacters[v & 15];
  }
  return result;
}
function concat(datas) {
  return "0x" + datas.map((d) => hexlify(d).substring(2)).join("");
}
function dataLength(data) {
  if (isHexString(data, true)) {
    return (data.length - 2) / 2;
  }
  return getBytes(data).length;
}
function dataSlice(data, start, end) {
  const bytes2 = getBytes(data);
  if (end != null && end > bytes2.length) {
    assert(false, "cannot slice beyond data bounds", "BUFFER_OVERRUN", {
      buffer: bytes2,
      length: bytes2.length,
      offset: end
    });
  }
  return hexlify(bytes2.slice(start == null ? 0 : start, end == null ? bytes2.length : end));
}
function zeroPad(data, length, left) {
  const bytes2 = getBytes(data);
  assert(length >= bytes2.length, "padding exceeds data length", "BUFFER_OVERRUN", {
    buffer: new Uint8Array(bytes2),
    length,
    offset: length + 1
  });
  const result = new Uint8Array(length);
  result.fill(0);
  if (left) {
    result.set(bytes2, length - bytes2.length);
  } else {
    result.set(bytes2, 0);
  }
  return hexlify(result);
}
function zeroPadValue(data, length) {
  return zeroPad(data, length, true);
}
function zeroPadBytes(data, length) {
  return zeroPad(data, length, false);
}

// ../node_modules/ethers/lib.esm/utils/maths.js
var BN_0 = BigInt(0);
var BN_1 = BigInt(1);
var maxValue = 9007199254740991;
function fromTwos(_value, _width) {
  const value = getUint(_value, "value");
  const width = BigInt(getNumber(_width, "width"));
  assert(value >> width === BN_0, "overflow", "NUMERIC_FAULT", {
    operation: "fromTwos",
    fault: "overflow",
    value: _value
  });
  if (value >> width - BN_1) {
    const mask2 = (BN_1 << width) - BN_1;
    return -((~value & mask2) + BN_1);
  }
  return value;
}
function toTwos(_value, _width) {
  let value = getBigInt(_value, "value");
  const width = BigInt(getNumber(_width, "width"));
  const limit = BN_1 << width - BN_1;
  if (value < BN_0) {
    value = -value;
    assert(value <= limit, "too low", "NUMERIC_FAULT", {
      operation: "toTwos",
      fault: "overflow",
      value: _value
    });
    const mask2 = (BN_1 << width) - BN_1;
    return (~value & mask2) + BN_1;
  } else {
    assert(value < limit, "too high", "NUMERIC_FAULT", {
      operation: "toTwos",
      fault: "overflow",
      value: _value
    });
  }
  return value;
}
function mask(_value, _bits) {
  const value = getUint(_value, "value");
  const bits = BigInt(getNumber(_bits, "bits"));
  return value & (BN_1 << bits) - BN_1;
}
function getBigInt(value, name) {
  switch (typeof value) {
    case "bigint":
      return value;
    case "number":
      assertArgument(Number.isInteger(value), "underflow", name || "value", value);
      assertArgument(value >= -maxValue && value <= maxValue, "overflow", name || "value", value);
      return BigInt(value);
    case "string":
      try {
        if (value === "") {
          throw new Error("empty string");
        }
        if (value[0] === "-" && value[1] !== "-") {
          return -BigInt(value.substring(1));
        }
        return BigInt(value);
      } catch (e) {
        assertArgument(false, `invalid BigNumberish string: ${e.message}`, name || "value", value);
      }
  }
  assertArgument(false, "invalid BigNumberish value", name || "value", value);
}
function getUint(value, name) {
  const result = getBigInt(value, name);
  assert(result >= BN_0, "unsigned value cannot be negative", "NUMERIC_FAULT", {
    fault: "overflow",
    operation: "getUint",
    value
  });
  return result;
}
var Nibbles = "0123456789abcdef";
function toBigInt(value) {
  if (value instanceof Uint8Array) {
    let result = "0x0";
    for (const v of value) {
      result += Nibbles[v >> 4];
      result += Nibbles[v & 15];
    }
    return BigInt(result);
  }
  return getBigInt(value);
}
function getNumber(value, name) {
  switch (typeof value) {
    case "bigint":
      assertArgument(value >= -maxValue && value <= maxValue, "overflow", name || "value", value);
      return Number(value);
    case "number":
      assertArgument(Number.isInteger(value), "underflow", name || "value", value);
      assertArgument(value >= -maxValue && value <= maxValue, "overflow", name || "value", value);
      return value;
    case "string":
      try {
        if (value === "") {
          throw new Error("empty string");
        }
        return getNumber(BigInt(value), name);
      } catch (e) {
        assertArgument(false, `invalid numeric string: ${e.message}`, name || "value", value);
      }
  }
  assertArgument(false, "invalid numeric value", name || "value", value);
}
function toNumber(value) {
  return getNumber(toBigInt(value));
}
function toBeHex(_value, _width) {
  const value = getUint(_value, "value");
  let result = value.toString(16);
  if (_width == null) {
    if (result.length % 2) {
      result = "0" + result;
    }
  } else {
    const width = getNumber(_width, "width");
    if (width === 0 && value === BN_0) {
      return "0x";
    }
    assert(width * 2 >= result.length, `value exceeds width (${width} bytes)`, "NUMERIC_FAULT", {
      operation: "toBeHex",
      fault: "overflow",
      value: _value
    });
    while (result.length < width * 2) {
      result = "0" + result;
    }
  }
  return "0x" + result;
}
function toBeArray(_value, _width) {
  const value = getUint(_value, "value");
  if (value === BN_0) {
    const width = _width != null ? getNumber(_width, "width") : 0;
    return new Uint8Array(width);
  }
  let hex2 = value.toString(16);
  if (hex2.length % 2) {
    hex2 = "0" + hex2;
  }
  if (_width != null) {
    const width = getNumber(_width, "width");
    while (hex2.length < width * 2) {
      hex2 = "00" + hex2;
    }
    assert(width * 2 === hex2.length, `value exceeds width (${width} bytes)`, "NUMERIC_FAULT", {
      operation: "toBeArray",
      fault: "overflow",
      value: _value
    });
  }
  const result = new Uint8Array(hex2.length / 2);
  for (let i = 0; i < result.length; i++) {
    const offset = i * 2;
    result[i] = parseInt(hex2.substring(offset, offset + 2), 16);
  }
  return result;
}

// ../node_modules/ethers/lib.esm/utils/utf8.js
function errorFunc(reason, offset, bytes2, output2, badCodepoint) {
  assertArgument(false, `invalid codepoint at offset ${offset}; ${reason}`, "bytes", bytes2);
}
function ignoreFunc(reason, offset, bytes2, output2, badCodepoint) {
  if (reason === "BAD_PREFIX" || reason === "UNEXPECTED_CONTINUE") {
    let i = 0;
    for (let o = offset + 1; o < bytes2.length; o++) {
      if (bytes2[o] >> 6 !== 2) {
        break;
      }
      i++;
    }
    return i;
  }
  if (reason === "OVERRUN") {
    return bytes2.length - offset - 1;
  }
  return 0;
}
function replaceFunc(reason, offset, bytes2, output2, badCodepoint) {
  if (reason === "OVERLONG") {
    assertArgument(typeof badCodepoint === "number", "invalid bad code point for replacement", "badCodepoint", badCodepoint);
    output2.push(badCodepoint);
    return 0;
  }
  output2.push(65533);
  return ignoreFunc(reason, offset, bytes2, output2, badCodepoint);
}
var Utf8ErrorFuncs = Object.freeze({
  error: errorFunc,
  ignore: ignoreFunc,
  replace: replaceFunc
});
function getUtf8CodePoints(_bytes, onError) {
  if (onError == null) {
    onError = Utf8ErrorFuncs.error;
  }
  const bytes2 = getBytes(_bytes, "bytes");
  const result = [];
  let i = 0;
  while (i < bytes2.length) {
    const c = bytes2[i++];
    if (c >> 7 === 0) {
      result.push(c);
      continue;
    }
    let extraLength = null;
    let overlongMask = null;
    if ((c & 224) === 192) {
      extraLength = 1;
      overlongMask = 127;
    } else if ((c & 240) === 224) {
      extraLength = 2;
      overlongMask = 2047;
    } else if ((c & 248) === 240) {
      extraLength = 3;
      overlongMask = 65535;
    } else {
      if ((c & 192) === 128) {
        i += onError("UNEXPECTED_CONTINUE", i - 1, bytes2, result);
      } else {
        i += onError("BAD_PREFIX", i - 1, bytes2, result);
      }
      continue;
    }
    if (i - 1 + extraLength >= bytes2.length) {
      i += onError("OVERRUN", i - 1, bytes2, result);
      continue;
    }
    let res = c & (1 << 8 - extraLength - 1) - 1;
    for (let j = 0; j < extraLength; j++) {
      let nextChar = bytes2[i];
      if ((nextChar & 192) != 128) {
        i += onError("MISSING_CONTINUE", i, bytes2, result);
        res = null;
        break;
      }
      ;
      res = res << 6 | nextChar & 63;
      i++;
    }
    if (res === null) {
      continue;
    }
    if (res > 1114111) {
      i += onError("OUT_OF_RANGE", i - 1 - extraLength, bytes2, result, res);
      continue;
    }
    if (res >= 55296 && res <= 57343) {
      i += onError("UTF16_SURROGATE", i - 1 - extraLength, bytes2, result, res);
      continue;
    }
    if (res <= overlongMask) {
      i += onError("OVERLONG", i - 1 - extraLength, bytes2, result, res);
      continue;
    }
    result.push(res);
  }
  return result;
}
function toUtf8Bytes(str, form) {
  assertArgument(typeof str === "string", "invalid string value", "str", str);
  if (form != null) {
    assertNormalize(form);
    str = str.normalize(form);
  }
  let result = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 128) {
      result.push(c);
    } else if (c < 2048) {
      result.push(c >> 6 | 192);
      result.push(c & 63 | 128);
    } else if ((c & 64512) == 55296) {
      i++;
      const c2 = str.charCodeAt(i);
      assertArgument(i < str.length && (c2 & 64512) === 56320, "invalid surrogate pair", "str", str);
      const pair = 65536 + ((c & 1023) << 10) + (c2 & 1023);
      result.push(pair >> 18 | 240);
      result.push(pair >> 12 & 63 | 128);
      result.push(pair >> 6 & 63 | 128);
      result.push(pair & 63 | 128);
    } else {
      result.push(c >> 12 | 224);
      result.push(c >> 6 & 63 | 128);
      result.push(c & 63 | 128);
    }
  }
  return new Uint8Array(result);
}
function _toUtf8String(codePoints) {
  return codePoints.map((codePoint) => {
    if (codePoint <= 65535) {
      return String.fromCharCode(codePoint);
    }
    codePoint -= 65536;
    return String.fromCharCode((codePoint >> 10 & 1023) + 55296, (codePoint & 1023) + 56320);
  }).join("");
}
function toUtf8String(bytes2, onError) {
  return _toUtf8String(getUtf8CodePoints(bytes2, onError));
}

// ../node_modules/ethers/lib.esm/utils/fixednumber.js
var BN_N1 = BigInt(-1);
var BN_02 = BigInt(0);
var BN_12 = BigInt(1);
var BN_5 = BigInt(5);
var _guard = {};
var Zeros = "0000";
while (Zeros.length < 80) {
  Zeros += Zeros;
}
function getTens(decimals) {
  let result = Zeros;
  while (result.length < decimals) {
    result += result;
  }
  return BigInt("1" + result.substring(0, decimals));
}
function checkValue(val, format, safeOp) {
  const width = BigInt(format.width);
  if (format.signed) {
    const limit = BN_12 << width - BN_12;
    assert(safeOp == null || val >= -limit && val < limit, "overflow", "NUMERIC_FAULT", {
      operation: safeOp,
      fault: "overflow",
      value: val
    });
    if (val > BN_02) {
      val = fromTwos(mask(val, width), width);
    } else {
      val = -fromTwos(mask(-val, width), width);
    }
  } else {
    const limit = BN_12 << width;
    assert(safeOp == null || val >= 0 && val < limit, "overflow", "NUMERIC_FAULT", {
      operation: safeOp,
      fault: "overflow",
      value: val
    });
    val = (val % limit + limit) % limit & limit - BN_12;
  }
  return val;
}
function getFormat(value) {
  if (typeof value === "number") {
    value = `fixed128x${value}`;
  }
  let signed = true;
  let width = 128;
  let decimals = 18;
  if (typeof value === "string") {
    if (value === "fixed") {
    } else if (value === "ufixed") {
      signed = false;
    } else {
      const match = value.match(/^(u?)fixed([0-9]+)x([0-9]+)$/);
      assertArgument(match, "invalid fixed format", "format", value);
      signed = match[1] !== "u";
      width = parseInt(match[2]);
      decimals = parseInt(match[3]);
    }
  } else if (value) {
    const v = value;
    const check = (key, type, defaultValue) => {
      if (v[key] == null) {
        return defaultValue;
      }
      assertArgument(typeof v[key] === type, "invalid fixed format (" + key + " not " + type + ")", "format." + key, v[key]);
      return v[key];
    };
    signed = check("signed", "boolean", signed);
    width = check("width", "number", width);
    decimals = check("decimals", "number", decimals);
  }
  assertArgument(width % 8 === 0, "invalid FixedNumber width (not byte aligned)", "format.width", width);
  assertArgument(decimals <= 80, "invalid FixedNumber decimals (too large)", "format.decimals", decimals);
  const name = (signed ? "" : "u") + "fixed" + String(width) + "x" + String(decimals);
  return { signed, width, decimals, name };
}
function toString(val, decimals) {
  let negative = "";
  if (val < BN_02) {
    negative = "-";
    val *= BN_N1;
  }
  let str = val.toString();
  if (decimals === 0) {
    return negative + str;
  }
  while (str.length <= decimals) {
    str = Zeros + str;
  }
  const index = str.length - decimals;
  str = str.substring(0, index) + "." + str.substring(index);
  while (str[0] === "0" && str[1] !== ".") {
    str = str.substring(1);
  }
  while (str[str.length - 1] === "0" && str[str.length - 2] !== ".") {
    str = str.substring(0, str.length - 1);
  }
  return negative + str;
}
var FixedNumber = class _FixedNumber {
  /**
   *  The specific fixed-point arithmetic field for this value.
   */
  format;
  #format;
  // The actual value (accounting for decimals)
  #val;
  // A base-10 value to multiple values by to maintain the magnitude
  #tens;
  /**
   *  This is a property so console.log shows a human-meaningful value.
   *
   *  @private
   */
  _value;
  // Use this when changing this file to get some typing info,
  // but then switch to any to mask the internal type
  //constructor(guard: any, value: bigint, format: _FixedFormat) {
  /**
   *  @private
   */
  constructor(guard, value, format) {
    assertPrivate(guard, _guard, "FixedNumber");
    this.#val = value;
    this.#format = format;
    const _value = toString(value, format.decimals);
    defineProperties(this, { format: format.name, _value });
    this.#tens = getTens(format.decimals);
  }
  /**
   *  If true, negative values are permitted, otherwise only
   *  positive values and zero are allowed.
   */
  get signed() {
    return this.#format.signed;
  }
  /**
   *  The number of bits available to store the value.
   */
  get width() {
    return this.#format.width;
  }
  /**
   *  The number of decimal places in the fixed-point arithment field.
   */
  get decimals() {
    return this.#format.decimals;
  }
  /**
   *  The value as an integer, based on the smallest unit the
   *  [[decimals]] allow.
   */
  get value() {
    return this.#val;
  }
  #checkFormat(other) {
    assertArgument(this.format === other.format, "incompatible format; use fixedNumber.toFormat", "other", other);
  }
  #checkValue(val, safeOp) {
    val = checkValue(val, this.#format, safeOp);
    return new _FixedNumber(_guard, val, this.#format);
  }
  #add(o, safeOp) {
    this.#checkFormat(o);
    return this.#checkValue(this.#val + o.#val, safeOp);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% added
   *  to %%other%%, ignoring overflow.
   */
  addUnsafe(other) {
    return this.#add(other);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% added
   *  to %%other%%. A [[NumericFaultError]] is thrown if overflow
   *  occurs.
   */
  add(other) {
    return this.#add(other, "add");
  }
  #sub(o, safeOp) {
    this.#checkFormat(o);
    return this.#checkValue(this.#val - o.#val, safeOp);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%other%% subtracted
   *  from %%this%%, ignoring overflow.
   */
  subUnsafe(other) {
    return this.#sub(other);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%other%% subtracted
   *  from %%this%%. A [[NumericFaultError]] is thrown if overflow
   *  occurs.
   */
  sub(other) {
    return this.#sub(other, "sub");
  }
  #mul(o, safeOp) {
    this.#checkFormat(o);
    return this.#checkValue(this.#val * o.#val / this.#tens, safeOp);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% multiplied
   *  by %%other%%, ignoring overflow and underflow (precision loss).
   */
  mulUnsafe(other) {
    return this.#mul(other);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% multiplied
   *  by %%other%%. A [[NumericFaultError]] is thrown if overflow
   *  occurs.
   */
  mul(other) {
    return this.#mul(other, "mul");
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% multiplied
   *  by %%other%%. A [[NumericFaultError]] is thrown if overflow
   *  occurs or if underflow (precision loss) occurs.
   */
  mulSignal(other) {
    this.#checkFormat(other);
    const value = this.#val * other.#val;
    assert(value % this.#tens === BN_02, "precision lost during signalling mul", "NUMERIC_FAULT", {
      operation: "mulSignal",
      fault: "underflow",
      value: this
    });
    return this.#checkValue(value / this.#tens, "mulSignal");
  }
  #div(o, safeOp) {
    assert(o.#val !== BN_02, "division by zero", "NUMERIC_FAULT", {
      operation: "div",
      fault: "divide-by-zero",
      value: this
    });
    this.#checkFormat(o);
    return this.#checkValue(this.#val * this.#tens / o.#val, safeOp);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% divided
   *  by %%other%%, ignoring underflow (precision loss). A
   *  [[NumericFaultError]] is thrown if overflow occurs.
   */
  divUnsafe(other) {
    return this.#div(other);
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% divided
   *  by %%other%%, ignoring underflow (precision loss). A
   *  [[NumericFaultError]] is thrown if overflow occurs.
   */
  div(other) {
    return this.#div(other, "div");
  }
  /**
   *  Returns a new [[FixedNumber]] with the result of %%this%% divided
   *  by %%other%%. A [[NumericFaultError]] is thrown if underflow
   *  (precision loss) occurs.
   */
  divSignal(other) {
    assert(other.#val !== BN_02, "division by zero", "NUMERIC_FAULT", {
      operation: "div",
      fault: "divide-by-zero",
      value: this
    });
    this.#checkFormat(other);
    const value = this.#val * this.#tens;
    assert(value % other.#val === BN_02, "precision lost during signalling div", "NUMERIC_FAULT", {
      operation: "divSignal",
      fault: "underflow",
      value: this
    });
    return this.#checkValue(value / other.#val, "divSignal");
  }
  /**
   *  Returns a comparison result between %%this%% and %%other%%.
   *
   *  This is suitable for use in sorting, where ``-1`` implies %%this%%
   *  is smaller, ``1`` implies %%this%% is larger and ``0`` implies
   *  both are equal.
   */
  cmp(other) {
    let a = this.value, b2 = other.value;
    const delta = this.decimals - other.decimals;
    if (delta > 0) {
      b2 *= getTens(delta);
    } else if (delta < 0) {
      a *= getTens(-delta);
    }
    if (a < b2) {
      return -1;
    }
    if (a > b2) {
      return 1;
    }
    return 0;
  }
  /**
   *  Returns true if %%other%% is equal to %%this%%.
   */
  eq(other) {
    return this.cmp(other) === 0;
  }
  /**
   *  Returns true if %%other%% is less than to %%this%%.
   */
  lt(other) {
    return this.cmp(other) < 0;
  }
  /**
   *  Returns true if %%other%% is less than or equal to %%this%%.
   */
  lte(other) {
    return this.cmp(other) <= 0;
  }
  /**
   *  Returns true if %%other%% is greater than to %%this%%.
   */
  gt(other) {
    return this.cmp(other) > 0;
  }
  /**
   *  Returns true if %%other%% is greater than or equal to %%this%%.
   */
  gte(other) {
    return this.cmp(other) >= 0;
  }
  /**
   *  Returns a new [[FixedNumber]] which is the largest **integer**
   *  that is less than or equal to %%this%%.
   *
   *  The decimal component of the result will always be ``0``.
   */
  floor() {
    let val = this.#val;
    if (this.#val < BN_02) {
      val -= this.#tens - BN_12;
    }
    val = this.#val / this.#tens * this.#tens;
    return this.#checkValue(val, "floor");
  }
  /**
   *  Returns a new [[FixedNumber]] which is the smallest **integer**
   *  that is greater than or equal to %%this%%.
   *
   *  The decimal component of the result will always be ``0``.
   */
  ceiling() {
    let val = this.#val;
    if (this.#val > BN_02) {
      val += this.#tens - BN_12;
    }
    val = this.#val / this.#tens * this.#tens;
    return this.#checkValue(val, "ceiling");
  }
  /**
   *  Returns a new [[FixedNumber]] with the decimal component
   *  rounded up on ties at %%decimals%% places.
   */
  round(decimals) {
    if (decimals == null) {
      decimals = 0;
    }
    if (decimals >= this.decimals) {
      return this;
    }
    const delta = this.decimals - decimals;
    const bump = BN_5 * getTens(delta - 1);
    let value = this.value + bump;
    const tens = getTens(delta);
    value = value / tens * tens;
    checkValue(value, this.#format, "round");
    return new _FixedNumber(_guard, value, this.#format);
  }
  /**
   *  Returns true if %%this%% is equal to ``0``.
   */
  isZero() {
    return this.#val === BN_02;
  }
  /**
   *  Returns true if %%this%% is less than ``0``.
   */
  isNegative() {
    return this.#val < BN_02;
  }
  /**
   *  Returns the string representation of %%this%%.
   */
  toString() {
    return this._value;
  }
  /**
   *  Returns a float approximation.
   *
   *  Due to IEEE 754 precission (or lack thereof), this function
   *  can only return an approximation and most values will contain
   *  rounding errors.
   */
  toUnsafeFloat() {
    return parseFloat(this.toString());
  }
  /**
   *  Return a new [[FixedNumber]] with the same value but has had
   *  its field set to %%format%%.
   *
   *  This will throw if the value cannot fit into %%format%%.
   */
  toFormat(format) {
    return _FixedNumber.fromString(this.toString(), format);
  }
  /**
   *  Creates a new [[FixedNumber]] for %%value%% divided by
   *  %%decimal%% places with %%format%%.
   *
   *  This will throw a [[NumericFaultError]] if %%value%% (once adjusted
   *  for %%decimals%%) cannot fit in %%format%%, either due to overflow
   *  or underflow (precision loss).
   */
  static fromValue(_value, _decimals, _format) {
    const decimals = _decimals == null ? 0 : getNumber(_decimals);
    const format = getFormat(_format);
    let value = getBigInt(_value, "value");
    const delta = decimals - format.decimals;
    if (delta > 0) {
      const tens = getTens(delta);
      assert(value % tens === BN_02, "value loses precision for format", "NUMERIC_FAULT", {
        operation: "fromValue",
        fault: "underflow",
        value: _value
      });
      value /= tens;
    } else if (delta < 0) {
      value *= getTens(-delta);
    }
    checkValue(value, format, "fromValue");
    return new _FixedNumber(_guard, value, format);
  }
  /**
   *  Creates a new [[FixedNumber]] for %%value%% with %%format%%.
   *
   *  This will throw a [[NumericFaultError]] if %%value%% cannot fit
   *  in %%format%%, either due to overflow or underflow (precision loss).
   */
  static fromString(_value, _format) {
    const match = _value.match(/^(-?)([0-9]*)\.?([0-9]*)$/);
    assertArgument(match && match[2].length + match[3].length > 0, "invalid FixedNumber string value", "value", _value);
    const format = getFormat(_format);
    let whole = match[2] || "0", decimal2 = match[3] || "";
    while (decimal2.length < format.decimals) {
      decimal2 += Zeros;
    }
    assert(decimal2.substring(format.decimals).match(/^0*$/), "too many decimals for format", "NUMERIC_FAULT", {
      operation: "fromString",
      fault: "underflow",
      value: _value
    });
    decimal2 = decimal2.substring(0, format.decimals);
    const value = BigInt(match[1] + whole + decimal2);
    checkValue(value, format, "fromString");
    return new _FixedNumber(_guard, value, format);
  }
  /**
   *  Creates a new [[FixedNumber]] with the big-endian representation
   *  %%value%% with %%format%%.
   *
   *  This will throw a [[NumericFaultError]] if %%value%% cannot fit
   *  in %%format%% due to overflow.
   */
  static fromBytes(_value, _format) {
    let value = toBigInt(getBytes(_value, "value"));
    const format = getFormat(_format);
    if (format.signed) {
      value = fromTwos(value, format.width);
    }
    checkValue(value, format, "fromBytes");
    return new _FixedNumber(_guard, value, format);
  }
};

// ../node_modules/ethers/lib.esm/utils/units.js
var names = [
  "wei",
  "kwei",
  "mwei",
  "gwei",
  "szabo",
  "finney",
  "ether"
];
function formatUnits(value, unit) {
  let decimals = 18;
  if (typeof unit === "string") {
    const index = names.indexOf(unit);
    assertArgument(index >= 0, "invalid unit", "unit", unit);
    decimals = 3 * index;
  } else if (unit != null) {
    decimals = getNumber(unit, "unit");
  }
  return FixedNumber.fromValue(value, decimals, { decimals, width: 512 }).toString();
}
function parseUnits(value, unit) {
  assertArgument(typeof value === "string", "value must be a string", "value", value);
  let decimals = 18;
  if (typeof unit === "string") {
    const index = names.indexOf(unit);
    assertArgument(index >= 0, "invalid unit", "unit", unit);
    decimals = 3 * index;
  } else if (unit != null) {
    decimals = getNumber(unit, "unit");
  }
  return FixedNumber.fromString(value, { decimals, width: 512 }).value;
}

// ../node_modules/ethers/lib.esm/abi/coders/abstract-coder.js
var WordSize = 32;
var Padding = new Uint8Array(WordSize);
var passProperties = ["then"];
var _guard2 = {};
var resultNames = /* @__PURE__ */ new WeakMap();
function getNames(result) {
  return resultNames.get(result);
}
function setNames(result, names2) {
  resultNames.set(result, names2);
}
function throwError(name, error) {
  const wrapped = new Error(`deferred error during ABI decoding triggered accessing ${name}`);
  wrapped.error = error;
  throw wrapped;
}
function toObject(names2, items, deep) {
  if (names2.indexOf(null) >= 0) {
    return items.map((item, index) => {
      if (item instanceof Result) {
        return toObject(getNames(item), item, deep);
      }
      return item;
    });
  }
  return names2.reduce((accum, name, index) => {
    let item = items.getValue(name);
    if (!(name in accum)) {
      if (deep && item instanceof Result) {
        item = toObject(getNames(item), item, deep);
      }
      accum[name] = item;
    }
    return accum;
  }, {});
}
var Result = class _Result extends Array {
  // No longer used; but cannot be removed as it will remove the
  // #private field from the .d.ts which may break backwards
  // compatibility
  #names;
  /**
   *  @private
   */
  constructor(...args) {
    const guard = args[0];
    let items = args[1];
    let names2 = (args[2] || []).slice();
    let wrap = true;
    if (guard !== _guard2) {
      items = args;
      names2 = [];
      wrap = false;
    }
    super(items.length);
    items.forEach((item, index) => {
      this[index] = item;
    });
    const nameCounts = names2.reduce((accum, name) => {
      if (typeof name === "string") {
        accum.set(name, (accum.get(name) || 0) + 1);
      }
      return accum;
    }, /* @__PURE__ */ new Map());
    setNames(this, Object.freeze(items.map((item, index) => {
      const name = names2[index];
      if (name != null && nameCounts.get(name) === 1) {
        return name;
      }
      return null;
    })));
    this.#names = [];
    if (this.#names == null) {
      void this.#names;
    }
    if (!wrap) {
      return;
    }
    Object.freeze(this);
    const proxy = new Proxy(this, {
      get: (target, prop, receiver) => {
        if (typeof prop === "string") {
          if (prop.match(/^[0-9]+$/)) {
            const index = getNumber(prop, "%index");
            if (index < 0 || index >= this.length) {
              throw new RangeError("out of result range");
            }
            const item = target[index];
            if (item instanceof Error) {
              throwError(`index ${index}`, item);
            }
            return item;
          }
          if (passProperties.indexOf(prop) >= 0) {
            return Reflect.get(target, prop, receiver);
          }
          const value = target[prop];
          if (value instanceof Function) {
            return function(...args2) {
              return value.apply(this === receiver ? target : this, args2);
            };
          } else if (!(prop in target)) {
            return target.getValue.apply(this === receiver ? target : this, [prop]);
          }
        }
        return Reflect.get(target, prop, receiver);
      }
    });
    setNames(proxy, getNames(this));
    return proxy;
  }
  /**
   *  Returns the Result as a normal Array. If %%deep%%, any children
   *  which are Result objects are also converted to a normal Array.
   *
   *  This will throw if there are any outstanding deferred
   *  errors.
   */
  toArray(deep) {
    const result = [];
    this.forEach((item, index) => {
      if (item instanceof Error) {
        throwError(`index ${index}`, item);
      }
      if (deep && item instanceof _Result) {
        item = item.toArray(deep);
      }
      result.push(item);
    });
    return result;
  }
  /**
   *  Returns the Result as an Object with each name-value pair. If
   *  %%deep%%, any children which are Result objects are also
   *  converted to an Object.
   *
   *  This will throw if any value is unnamed, or if there are
   *  any outstanding deferred errors.
   */
  toObject(deep) {
    const names2 = getNames(this);
    return names2.reduce((accum, name, index) => {
      assert(name != null, `value at index ${index} unnamed`, "UNSUPPORTED_OPERATION", {
        operation: "toObject()"
      });
      return toObject(names2, this, deep);
    }, {});
  }
  /**
   *  @_ignore
   */
  slice(start, end) {
    if (start == null) {
      start = 0;
    }
    if (start < 0) {
      start += this.length;
      if (start < 0) {
        start = 0;
      }
    }
    if (end == null) {
      end = this.length;
    }
    if (end < 0) {
      end += this.length;
      if (end < 0) {
        end = 0;
      }
    }
    if (end > this.length) {
      end = this.length;
    }
    const _names = getNames(this);
    const result = [], names2 = [];
    for (let i = start; i < end; i++) {
      result.push(this[i]);
      names2.push(_names[i]);
    }
    return new _Result(_guard2, result, names2);
  }
  /**
   *  @_ignore
   */
  filter(callback, thisArg) {
    const _names = getNames(this);
    const result = [], names2 = [];
    for (let i = 0; i < this.length; i++) {
      const item = this[i];
      if (item instanceof Error) {
        throwError(`index ${i}`, item);
      }
      if (callback.call(thisArg, item, i, this)) {
        result.push(item);
        names2.push(_names[i]);
      }
    }
    return new _Result(_guard2, result, names2);
  }
  /**
   *  @_ignore
   */
  map(callback, thisArg) {
    const result = [];
    for (let i = 0; i < this.length; i++) {
      const item = this[i];
      if (item instanceof Error) {
        throwError(`index ${i}`, item);
      }
      result.push(callback.call(thisArg, item, i, this));
    }
    return result;
  }
  /**
   *  Returns the value for %%name%%.
   *
   *  Since it is possible to have a key whose name conflicts with
   *  a method on a [[Result]] or its superclass Array, or any
   *  JavaScript keyword, this ensures all named values are still
   *  accessible by name.
   */
  getValue(name) {
    const index = getNames(this).indexOf(name);
    if (index === -1) {
      return void 0;
    }
    const value = this[index];
    if (value instanceof Error) {
      throwError(`property ${JSON.stringify(name)}`, value.error);
    }
    return value;
  }
  /**
   *  Creates a new [[Result]] for %%items%% with each entry
   *  also accessible by its corresponding name in %%keys%%.
   */
  static fromItems(items, keys) {
    return new _Result(_guard2, items, keys);
  }
};
function getValue(value) {
  let bytes2 = toBeArray(value);
  assert(bytes2.length <= WordSize, "value out-of-bounds", "BUFFER_OVERRUN", { buffer: bytes2, length: WordSize, offset: bytes2.length });
  if (bytes2.length !== WordSize) {
    bytes2 = getBytesCopy(concat([Padding.slice(bytes2.length % WordSize), bytes2]));
  }
  return bytes2;
}
var Coder = class {
  // The coder name:
  //   - address, uint256, tuple, array, etc.
  name;
  // The fully expanded type, including composite types:
  //   - address, uint256, tuple(address,bytes), uint256[3][4][],  etc.
  type;
  // The localName bound in the signature, in this example it is "baz":
  //   - tuple(address foo, uint bar) baz
  localName;
  // Whether this type is dynamic:
  //  - Dynamic: bytes, string, address[], tuple(boolean[]), etc.
  //  - Not Dynamic: address, uint256, boolean[3], tuple(address, uint8)
  dynamic;
  constructor(name, type, localName, dynamic) {
    defineProperties(this, { name, type, localName, dynamic }, {
      name: "string",
      type: "string",
      localName: "string",
      dynamic: "boolean"
    });
  }
  _throwError(message, value) {
    assertArgument(false, message, this.localName, value);
  }
};
var Writer = class {
  // An array of WordSize lengthed objects to concatenation
  #data;
  #dataLength;
  constructor() {
    this.#data = [];
    this.#dataLength = 0;
  }
  get data() {
    return concat(this.#data);
  }
  get length() {
    return this.#dataLength;
  }
  #writeData(data) {
    this.#data.push(data);
    this.#dataLength += data.length;
    return data.length;
  }
  appendWriter(writer) {
    return this.#writeData(getBytesCopy(writer.data));
  }
  // Arrayish item; pad on the right to *nearest* WordSize
  writeBytes(value) {
    let bytes2 = getBytesCopy(value);
    const paddingOffset = bytes2.length % WordSize;
    if (paddingOffset) {
      bytes2 = getBytesCopy(concat([bytes2, Padding.slice(paddingOffset)]));
    }
    return this.#writeData(bytes2);
  }
  // Numeric item; pad on the left *to* WordSize
  writeValue(value) {
    return this.#writeData(getValue(value));
  }
  // Inserts a numeric place-holder, returning a callback that can
  // be used to asjust the value later
  writeUpdatableValue() {
    const offset = this.#data.length;
    this.#data.push(Padding);
    this.#dataLength += WordSize;
    return (value) => {
      this.#data[offset] = getValue(value);
    };
  }
};
var Reader = class _Reader {
  // Allows incomplete unpadded data to be read; otherwise an error
  // is raised if attempting to overrun the buffer. This is required
  // to deal with an old Solidity bug, in which event data for
  // external (not public thoguh) was tightly packed.
  allowLoose;
  #data;
  #offset;
  #bytesRead;
  #parent;
  #maxInflation;
  constructor(data, allowLoose, maxInflation) {
    defineProperties(this, { allowLoose: !!allowLoose });
    this.#data = getBytesCopy(data);
    this.#bytesRead = 0;
    this.#parent = null;
    this.#maxInflation = maxInflation != null ? maxInflation : 1024;
    this.#offset = 0;
  }
  get data() {
    return hexlify(this.#data);
  }
  get dataLength() {
    return this.#data.length;
  }
  get consumed() {
    return this.#offset;
  }
  get bytes() {
    return new Uint8Array(this.#data);
  }
  #incrementBytesRead(count) {
    if (this.#parent) {
      return this.#parent.#incrementBytesRead(count);
    }
    this.#bytesRead += count;
    assert(this.#maxInflation < 1 || this.#bytesRead <= this.#maxInflation * this.dataLength, `compressed ABI data exceeds inflation ratio of ${this.#maxInflation} ( see: https://github.com/ethers-io/ethers.js/issues/4537 )`, "BUFFER_OVERRUN", {
      buffer: getBytesCopy(this.#data),
      offset: this.#offset,
      length: count,
      info: {
        bytesRead: this.#bytesRead,
        dataLength: this.dataLength
      }
    });
  }
  #peekBytes(offset, length, loose) {
    let alignedLength = Math.ceil(length / WordSize) * WordSize;
    if (this.#offset + alignedLength > this.#data.length) {
      if (this.allowLoose && loose && this.#offset + length <= this.#data.length) {
        alignedLength = length;
      } else {
        assert(false, "data out-of-bounds", "BUFFER_OVERRUN", {
          buffer: getBytesCopy(this.#data),
          length: this.#data.length,
          offset: this.#offset + alignedLength
        });
      }
    }
    return this.#data.slice(this.#offset, this.#offset + alignedLength);
  }
  // Create a sub-reader with the same underlying data, but offset
  subReader(offset) {
    const reader = new _Reader(this.#data.slice(this.#offset + offset), this.allowLoose, this.#maxInflation);
    reader.#parent = this;
    return reader;
  }
  // Read bytes
  readBytes(length, loose) {
    let bytes2 = this.#peekBytes(0, length, !!loose);
    this.#incrementBytesRead(length);
    this.#offset += bytes2.length;
    return bytes2.slice(0, length);
  }
  // Read a numeric values
  readValue() {
    return toBigInt(this.readBytes(WordSize));
  }
  readIndex() {
    return toNumber(this.readBytes(WordSize));
  }
};

// ../node_modules/@noble/hashes/esm/_assert.js
function number(n2) {
  if (!Number.isSafeInteger(n2) || n2 < 0)
    throw new Error(`Wrong positive integer: ${n2}`);
}
function bytes(b2, ...lengths) {
  if (!(b2 instanceof Uint8Array))
    throw new Error("Expected Uint8Array");
  if (lengths.length > 0 && !lengths.includes(b2.length))
    throw new Error(`Expected Uint8Array of length ${lengths}, not of length=${b2.length}`);
}
function exists(instance, checkFinished = true) {
  if (instance.destroyed)
    throw new Error("Hash instance has been destroyed");
  if (checkFinished && instance.finished)
    throw new Error("Hash#digest() has already been called");
}
function output(out, instance) {
  bytes(out);
  const min = instance.outputLen;
  if (out.length < min) {
    throw new Error(`digestInto() expects output buffer of length at least ${min}`);
  }
}

// ../node_modules/@noble/hashes/esm/utils.js
var u8a = (a) => a instanceof Uint8Array;
var u32 = (arr) => new Uint32Array(arr.buffer, arr.byteOffset, Math.floor(arr.byteLength / 4));
var isLE = new Uint8Array(new Uint32Array([287454020]).buffer)[0] === 68;
if (!isLE)
  throw new Error("Non little-endian hardware is not supported");
function utf8ToBytes(str) {
  if (typeof str !== "string")
    throw new Error(`utf8ToBytes expected string, got ${typeof str}`);
  return new Uint8Array(new TextEncoder().encode(str));
}
function toBytes(data) {
  if (typeof data === "string")
    data = utf8ToBytes(data);
  if (!u8a(data))
    throw new Error(`expected Uint8Array, got ${typeof data}`);
  return data;
}
var Hash = class {
  // Safe version that clones internal state
  clone() {
    return this._cloneInto();
  }
};
var toStr = {}.toString;
function wrapConstructor(hashCons) {
  const hashC = (msg) => hashCons().update(toBytes(msg)).digest();
  const tmp = hashCons();
  hashC.outputLen = tmp.outputLen;
  hashC.blockLen = tmp.blockLen;
  hashC.create = () => hashCons();
  return hashC;
}
function wrapXOFConstructorWithOpts(hashCons) {
  const hashC = (msg, opts) => hashCons(opts).update(toBytes(msg)).digest();
  const tmp = hashCons({});
  hashC.outputLen = tmp.outputLen;
  hashC.blockLen = tmp.blockLen;
  hashC.create = (opts) => hashCons(opts);
  return hashC;
}

// ../node_modules/@noble/hashes/esm/_u64.js
var U32_MASK64 = /* @__PURE__ */ BigInt(2 ** 32 - 1);
var _32n = /* @__PURE__ */ BigInt(32);
function fromBig(n2, le = false) {
  if (le)
    return { h: Number(n2 & U32_MASK64), l: Number(n2 >> _32n & U32_MASK64) };
  return { h: Number(n2 >> _32n & U32_MASK64) | 0, l: Number(n2 & U32_MASK64) | 0 };
}
function split(lst, le = false) {
  let Ah = new Uint32Array(lst.length);
  let Al = new Uint32Array(lst.length);
  for (let i = 0; i < lst.length; i++) {
    const { h, l } = fromBig(lst[i], le);
    [Ah[i], Al[i]] = [h, l];
  }
  return [Ah, Al];
}
var rotlSH = (h, l, s) => h << s | l >>> 32 - s;
var rotlSL = (h, l, s) => l << s | h >>> 32 - s;
var rotlBH = (h, l, s) => l << s - 32 | h >>> 64 - s;
var rotlBL = (h, l, s) => h << s - 32 | l >>> 64 - s;

// ../node_modules/@noble/hashes/esm/sha3.js
var [SHA3_PI, SHA3_ROTL, _SHA3_IOTA] = [[], [], []];
var _0n = /* @__PURE__ */ BigInt(0);
var _1n = /* @__PURE__ */ BigInt(1);
var _2n = /* @__PURE__ */ BigInt(2);
var _7n = /* @__PURE__ */ BigInt(7);
var _256n = /* @__PURE__ */ BigInt(256);
var _0x71n = /* @__PURE__ */ BigInt(113);
for (let round = 0, R = _1n, x = 1, y = 0; round < 24; round++) {
  [x, y] = [y, (2 * x + 3 * y) % 5];
  SHA3_PI.push(2 * (5 * y + x));
  SHA3_ROTL.push((round + 1) * (round + 2) / 2 % 64);
  let t = _0n;
  for (let j = 0; j < 7; j++) {
    R = (R << _1n ^ (R >> _7n) * _0x71n) % _256n;
    if (R & _2n)
      t ^= _1n << (_1n << /* @__PURE__ */ BigInt(j)) - _1n;
  }
  _SHA3_IOTA.push(t);
}
var [SHA3_IOTA_H, SHA3_IOTA_L] = /* @__PURE__ */ split(_SHA3_IOTA, true);
var rotlH = (h, l, s) => s > 32 ? rotlBH(h, l, s) : rotlSH(h, l, s);
var rotlL = (h, l, s) => s > 32 ? rotlBL(h, l, s) : rotlSL(h, l, s);
function keccakP(s, rounds = 24) {
  const B = new Uint32Array(5 * 2);
  for (let round = 24 - rounds; round < 24; round++) {
    for (let x = 0; x < 10; x++)
      B[x] = s[x] ^ s[x + 10] ^ s[x + 20] ^ s[x + 30] ^ s[x + 40];
    for (let x = 0; x < 10; x += 2) {
      const idx1 = (x + 8) % 10;
      const idx0 = (x + 2) % 10;
      const B0 = B[idx0];
      const B1 = B[idx0 + 1];
      const Th = rotlH(B0, B1, 1) ^ B[idx1];
      const Tl = rotlL(B0, B1, 1) ^ B[idx1 + 1];
      for (let y = 0; y < 50; y += 10) {
        s[x + y] ^= Th;
        s[x + y + 1] ^= Tl;
      }
    }
    let curH = s[2];
    let curL = s[3];
    for (let t = 0; t < 24; t++) {
      const shift = SHA3_ROTL[t];
      const Th = rotlH(curH, curL, shift);
      const Tl = rotlL(curH, curL, shift);
      const PI = SHA3_PI[t];
      curH = s[PI];
      curL = s[PI + 1];
      s[PI] = Th;
      s[PI + 1] = Tl;
    }
    for (let y = 0; y < 50; y += 10) {
      for (let x = 0; x < 10; x++)
        B[x] = s[y + x];
      for (let x = 0; x < 10; x++)
        s[y + x] ^= ~B[(x + 2) % 10] & B[(x + 4) % 10];
    }
    s[0] ^= SHA3_IOTA_H[round];
    s[1] ^= SHA3_IOTA_L[round];
  }
  B.fill(0);
}
var Keccak = class _Keccak extends Hash {
  // NOTE: we accept arguments in bytes instead of bits here.
  constructor(blockLen, suffix, outputLen, enableXOF = false, rounds = 24) {
    super();
    this.blockLen = blockLen;
    this.suffix = suffix;
    this.outputLen = outputLen;
    this.enableXOF = enableXOF;
    this.rounds = rounds;
    this.pos = 0;
    this.posOut = 0;
    this.finished = false;
    this.destroyed = false;
    number(outputLen);
    if (0 >= this.blockLen || this.blockLen >= 200)
      throw new Error("Sha3 supports only keccak-f1600 function");
    this.state = new Uint8Array(200);
    this.state32 = u32(this.state);
  }
  keccak() {
    keccakP(this.state32, this.rounds);
    this.posOut = 0;
    this.pos = 0;
  }
  update(data) {
    exists(this);
    const { blockLen, state } = this;
    data = toBytes(data);
    const len = data.length;
    for (let pos = 0; pos < len; ) {
      const take = Math.min(blockLen - this.pos, len - pos);
      for (let i = 0; i < take; i++)
        state[this.pos++] ^= data[pos++];
      if (this.pos === blockLen)
        this.keccak();
    }
    return this;
  }
  finish() {
    if (this.finished)
      return;
    this.finished = true;
    const { state, suffix, pos, blockLen } = this;
    state[pos] ^= suffix;
    if ((suffix & 128) !== 0 && pos === blockLen - 1)
      this.keccak();
    state[blockLen - 1] ^= 128;
    this.keccak();
  }
  writeInto(out) {
    exists(this, false);
    bytes(out);
    this.finish();
    const bufferOut = this.state;
    const { blockLen } = this;
    for (let pos = 0, len = out.length; pos < len; ) {
      if (this.posOut >= blockLen)
        this.keccak();
      const take = Math.min(blockLen - this.posOut, len - pos);
      out.set(bufferOut.subarray(this.posOut, this.posOut + take), pos);
      this.posOut += take;
      pos += take;
    }
    return out;
  }
  xofInto(out) {
    if (!this.enableXOF)
      throw new Error("XOF is not possible for this instance");
    return this.writeInto(out);
  }
  xof(bytes2) {
    number(bytes2);
    return this.xofInto(new Uint8Array(bytes2));
  }
  digestInto(out) {
    output(out, this);
    if (this.finished)
      throw new Error("digest() was already called");
    this.writeInto(out);
    this.destroy();
    return out;
  }
  digest() {
    return this.digestInto(new Uint8Array(this.outputLen));
  }
  destroy() {
    this.destroyed = true;
    this.state.fill(0);
  }
  _cloneInto(to) {
    const { blockLen, suffix, outputLen, rounds, enableXOF } = this;
    to || (to = new _Keccak(blockLen, suffix, outputLen, enableXOF, rounds));
    to.state32.set(this.state32);
    to.pos = this.pos;
    to.posOut = this.posOut;
    to.finished = this.finished;
    to.rounds = rounds;
    to.suffix = suffix;
    to.outputLen = outputLen;
    to.enableXOF = enableXOF;
    to.destroyed = this.destroyed;
    return to;
  }
};
var gen = (suffix, blockLen, outputLen) => wrapConstructor(() => new Keccak(blockLen, suffix, outputLen));
var sha3_224 = /* @__PURE__ */ gen(6, 144, 224 / 8);
var sha3_256 = /* @__PURE__ */ gen(6, 136, 256 / 8);
var sha3_384 = /* @__PURE__ */ gen(6, 104, 384 / 8);
var sha3_512 = /* @__PURE__ */ gen(6, 72, 512 / 8);
var keccak_224 = /* @__PURE__ */ gen(1, 144, 224 / 8);
var keccak_256 = /* @__PURE__ */ gen(1, 136, 256 / 8);
var keccak_384 = /* @__PURE__ */ gen(1, 104, 384 / 8);
var keccak_512 = /* @__PURE__ */ gen(1, 72, 512 / 8);
var genShake = (suffix, blockLen, outputLen) => wrapXOFConstructorWithOpts((opts = {}) => new Keccak(blockLen, suffix, opts.dkLen === void 0 ? outputLen : opts.dkLen, true));
var shake128 = /* @__PURE__ */ genShake(31, 168, 128 / 8);
var shake256 = /* @__PURE__ */ genShake(31, 136, 256 / 8);

// ../node_modules/ethers/lib.esm/crypto/keccak.js
var locked = false;
var _keccak256 = function(data) {
  return keccak_256(data);
};
var __keccak256 = _keccak256;
function keccak256(_data) {
  const data = getBytes(_data, "data");
  return hexlify(__keccak256(data));
}
keccak256._ = _keccak256;
keccak256.lock = function() {
  locked = true;
};
keccak256.register = function(func) {
  if (locked) {
    throw new TypeError("keccak256 is locked");
  }
  __keccak256 = func;
};
Object.freeze(keccak256);

// ../node_modules/ethers/lib.esm/constants/hashes.js
var ZeroHash = "0x0000000000000000000000000000000000000000000000000000000000000000";

// ../node_modules/ethers/lib.esm/address/address.js
var BN_03 = BigInt(0);
var BN_36 = BigInt(36);
function getChecksumAddress(address12) {
  address12 = address12.toLowerCase();
  const chars = address12.substring(2).split("");
  const expanded = new Uint8Array(40);
  for (let i = 0; i < 40; i++) {
    expanded[i] = chars[i].charCodeAt(0);
  }
  const hashed = getBytes(keccak256(expanded));
  for (let i = 0; i < 40; i += 2) {
    if (hashed[i >> 1] >> 4 >= 8) {
      chars[i] = chars[i].toUpperCase();
    }
    if ((hashed[i >> 1] & 15) >= 8) {
      chars[i + 1] = chars[i + 1].toUpperCase();
    }
  }
  return "0x" + chars.join("");
}
var ibanLookup = {};
for (let i = 0; i < 10; i++) {
  ibanLookup[String(i)] = String(i);
}
for (let i = 0; i < 26; i++) {
  ibanLookup[String.fromCharCode(65 + i)] = String(10 + i);
}
var safeDigits = 15;
function ibanChecksum(address12) {
  address12 = address12.toUpperCase();
  address12 = address12.substring(4) + address12.substring(0, 2) + "00";
  let expanded = address12.split("").map((c) => {
    return ibanLookup[c];
  }).join("");
  while (expanded.length >= safeDigits) {
    let block = expanded.substring(0, safeDigits);
    expanded = parseInt(block, 10) % 97 + expanded.substring(block.length);
  }
  let checksum = String(98 - parseInt(expanded, 10) % 97);
  while (checksum.length < 2) {
    checksum = "0" + checksum;
  }
  return checksum;
}
var Base36 = (function() {
  ;
  const result = {};
  for (let i = 0; i < 36; i++) {
    const key = "0123456789abcdefghijklmnopqrstuvwxyz"[i];
    result[key] = BigInt(i);
  }
  return result;
})();
function fromBase36(value) {
  value = value.toLowerCase();
  let result = BN_03;
  for (let i = 0; i < value.length; i++) {
    result = result * BN_36 + Base36[value[i]];
  }
  return result;
}
function getAddress(address12) {
  assertArgument(typeof address12 === "string", "invalid address", "address", address12);
  if (address12.match(/^(0x)?[0-9a-fA-F]{40}$/)) {
    if (!address12.startsWith("0x")) {
      address12 = "0x" + address12;
    }
    const result = getChecksumAddress(address12);
    assertArgument(!address12.match(/([A-F].*[a-f])|([a-f].*[A-F])/) || result === address12, "bad address checksum", "address", address12);
    return result;
  }
  if (address12.match(/^XE[0-9]{2}[0-9A-Za-z]{30,31}$/)) {
    assertArgument(address12.substring(2, 4) === ibanChecksum(address12), "bad icap checksum", "address", address12);
    let result = fromBase36(address12.substring(4)).toString(16);
    while (result.length < 40) {
      result = "0" + result;
    }
    return getChecksumAddress("0x" + result);
  }
  assertArgument(false, "invalid address", "address", address12);
}

// ../node_modules/ethers/lib.esm/abi/typed.js
var _gaurd = {};
function n(value, width) {
  let signed = false;
  if (width < 0) {
    signed = true;
    width *= -1;
  }
  return new Typed(_gaurd, `${signed ? "" : "u"}int${width}`, value, { signed, width });
}
function b(value, size) {
  return new Typed(_gaurd, `bytes${size ? size : ""}`, value, { size });
}
var _typedSymbol = /* @__PURE__ */ Symbol.for("_ethers_typed");
var Typed = class _Typed {
  /**
   *  The type, as a Solidity-compatible type.
   */
  type;
  /**
   *  The actual value.
   */
  value;
  #options;
  /**
   *  @_ignore:
   */
  _typedSymbol;
  /**
   *  @_ignore:
   */
  constructor(gaurd, type, value, options) {
    if (options == null) {
      options = null;
    }
    assertPrivate(_gaurd, gaurd, "Typed");
    defineProperties(this, { _typedSymbol, type, value });
    this.#options = options;
    this.format();
  }
  /**
   *  Format the type as a Human-Readable type.
   */
  format() {
    if (this.type === "array") {
      throw new Error("");
    } else if (this.type === "dynamicArray") {
      throw new Error("");
    } else if (this.type === "tuple") {
      return `tuple(${this.value.map((v) => v.format()).join(",")})`;
    }
    return this.type;
  }
  /**
   *  The default value returned by this type.
   */
  defaultValue() {
    return 0;
  }
  /**
   *  The minimum value for numeric types.
   */
  minValue() {
    return 0;
  }
  /**
   *  The maximum value for numeric types.
   */
  maxValue() {
    return 0;
  }
  /**
   *  Returns ``true`` and provides a type guard is this is a [[TypedBigInt]].
   */
  isBigInt() {
    return !!this.type.match(/^u?int[0-9]+$/);
  }
  /**
   *  Returns ``true`` and provides a type guard is this is a [[TypedData]].
   */
  isData() {
    return this.type.startsWith("bytes");
  }
  /**
   *  Returns ``true`` and provides a type guard is this is a [[TypedString]].
   */
  isString() {
    return this.type === "string";
  }
  /**
   *  Returns the tuple name, if this is a tuple. Throws otherwise.
   */
  get tupleName() {
    if (this.type !== "tuple") {
      throw TypeError("not a tuple");
    }
    return this.#options;
  }
  // Returns the length of this type as an array
  // - `null` indicates the length is unforced, it could be dynamic
  // - `-1` indicates the length is dynamic
  // - any other value indicates it is a static array and is its length
  /**
   *  Returns the length of the array type or ``-1`` if it is dynamic.
   *
   *  Throws if the type is not an array.
   */
  get arrayLength() {
    if (this.type !== "array") {
      throw TypeError("not an array");
    }
    if (this.#options === true) {
      return -1;
    }
    if (this.#options === false) {
      return this.value.length;
    }
    return null;
  }
  /**
   *  Returns a new **Typed** of %%type%% with the %%value%%.
   */
  static from(type, value) {
    return new _Typed(_gaurd, type, value);
  }
  /**
   *  Return a new ``uint8`` type for %%v%%.
   */
  static uint8(v) {
    return n(v, 8);
  }
  /**
   *  Return a new ``uint16`` type for %%v%%.
   */
  static uint16(v) {
    return n(v, 16);
  }
  /**
   *  Return a new ``uint24`` type for %%v%%.
   */
  static uint24(v) {
    return n(v, 24);
  }
  /**
   *  Return a new ``uint32`` type for %%v%%.
   */
  static uint32(v) {
    return n(v, 32);
  }
  /**
   *  Return a new ``uint40`` type for %%v%%.
   */
  static uint40(v) {
    return n(v, 40);
  }
  /**
   *  Return a new ``uint48`` type for %%v%%.
   */
  static uint48(v) {
    return n(v, 48);
  }
  /**
   *  Return a new ``uint56`` type for %%v%%.
   */
  static uint56(v) {
    return n(v, 56);
  }
  /**
   *  Return a new ``uint64`` type for %%v%%.
   */
  static uint64(v) {
    return n(v, 64);
  }
  /**
   *  Return a new ``uint72`` type for %%v%%.
   */
  static uint72(v) {
    return n(v, 72);
  }
  /**
   *  Return a new ``uint80`` type for %%v%%.
   */
  static uint80(v) {
    return n(v, 80);
  }
  /**
   *  Return a new ``uint88`` type for %%v%%.
   */
  static uint88(v) {
    return n(v, 88);
  }
  /**
   *  Return a new ``uint96`` type for %%v%%.
   */
  static uint96(v) {
    return n(v, 96);
  }
  /**
   *  Return a new ``uint104`` type for %%v%%.
   */
  static uint104(v) {
    return n(v, 104);
  }
  /**
   *  Return a new ``uint112`` type for %%v%%.
   */
  static uint112(v) {
    return n(v, 112);
  }
  /**
   *  Return a new ``uint120`` type for %%v%%.
   */
  static uint120(v) {
    return n(v, 120);
  }
  /**
   *  Return a new ``uint128`` type for %%v%%.
   */
  static uint128(v) {
    return n(v, 128);
  }
  /**
   *  Return a new ``uint136`` type for %%v%%.
   */
  static uint136(v) {
    return n(v, 136);
  }
  /**
   *  Return a new ``uint144`` type for %%v%%.
   */
  static uint144(v) {
    return n(v, 144);
  }
  /**
   *  Return a new ``uint152`` type for %%v%%.
   */
  static uint152(v) {
    return n(v, 152);
  }
  /**
   *  Return a new ``uint160`` type for %%v%%.
   */
  static uint160(v) {
    return n(v, 160);
  }
  /**
   *  Return a new ``uint168`` type for %%v%%.
   */
  static uint168(v) {
    return n(v, 168);
  }
  /**
   *  Return a new ``uint176`` type for %%v%%.
   */
  static uint176(v) {
    return n(v, 176);
  }
  /**
   *  Return a new ``uint184`` type for %%v%%.
   */
  static uint184(v) {
    return n(v, 184);
  }
  /**
   *  Return a new ``uint192`` type for %%v%%.
   */
  static uint192(v) {
    return n(v, 192);
  }
  /**
   *  Return a new ``uint200`` type for %%v%%.
   */
  static uint200(v) {
    return n(v, 200);
  }
  /**
   *  Return a new ``uint208`` type for %%v%%.
   */
  static uint208(v) {
    return n(v, 208);
  }
  /**
   *  Return a new ``uint216`` type for %%v%%.
   */
  static uint216(v) {
    return n(v, 216);
  }
  /**
   *  Return a new ``uint224`` type for %%v%%.
   */
  static uint224(v) {
    return n(v, 224);
  }
  /**
   *  Return a new ``uint232`` type for %%v%%.
   */
  static uint232(v) {
    return n(v, 232);
  }
  /**
   *  Return a new ``uint240`` type for %%v%%.
   */
  static uint240(v) {
    return n(v, 240);
  }
  /**
   *  Return a new ``uint248`` type for %%v%%.
   */
  static uint248(v) {
    return n(v, 248);
  }
  /**
   *  Return a new ``uint256`` type for %%v%%.
   */
  static uint256(v) {
    return n(v, 256);
  }
  /**
   *  Return a new ``uint256`` type for %%v%%.
   */
  static uint(v) {
    return n(v, 256);
  }
  /**
   *  Return a new ``int8`` type for %%v%%.
   */
  static int8(v) {
    return n(v, -8);
  }
  /**
   *  Return a new ``int16`` type for %%v%%.
   */
  static int16(v) {
    return n(v, -16);
  }
  /**
   *  Return a new ``int24`` type for %%v%%.
   */
  static int24(v) {
    return n(v, -24);
  }
  /**
   *  Return a new ``int32`` type for %%v%%.
   */
  static int32(v) {
    return n(v, -32);
  }
  /**
   *  Return a new ``int40`` type for %%v%%.
   */
  static int40(v) {
    return n(v, -40);
  }
  /**
   *  Return a new ``int48`` type for %%v%%.
   */
  static int48(v) {
    return n(v, -48);
  }
  /**
   *  Return a new ``int56`` type for %%v%%.
   */
  static int56(v) {
    return n(v, -56);
  }
  /**
   *  Return a new ``int64`` type for %%v%%.
   */
  static int64(v) {
    return n(v, -64);
  }
  /**
   *  Return a new ``int72`` type for %%v%%.
   */
  static int72(v) {
    return n(v, -72);
  }
  /**
   *  Return a new ``int80`` type for %%v%%.
   */
  static int80(v) {
    return n(v, -80);
  }
  /**
   *  Return a new ``int88`` type for %%v%%.
   */
  static int88(v) {
    return n(v, -88);
  }
  /**
   *  Return a new ``int96`` type for %%v%%.
   */
  static int96(v) {
    return n(v, -96);
  }
  /**
   *  Return a new ``int104`` type for %%v%%.
   */
  static int104(v) {
    return n(v, -104);
  }
  /**
   *  Return a new ``int112`` type for %%v%%.
   */
  static int112(v) {
    return n(v, -112);
  }
  /**
   *  Return a new ``int120`` type for %%v%%.
   */
  static int120(v) {
    return n(v, -120);
  }
  /**
   *  Return a new ``int128`` type for %%v%%.
   */
  static int128(v) {
    return n(v, -128);
  }
  /**
   *  Return a new ``int136`` type for %%v%%.
   */
  static int136(v) {
    return n(v, -136);
  }
  /**
   *  Return a new ``int144`` type for %%v%%.
   */
  static int144(v) {
    return n(v, -144);
  }
  /**
   *  Return a new ``int52`` type for %%v%%.
   */
  static int152(v) {
    return n(v, -152);
  }
  /**
   *  Return a new ``int160`` type for %%v%%.
   */
  static int160(v) {
    return n(v, -160);
  }
  /**
   *  Return a new ``int168`` type for %%v%%.
   */
  static int168(v) {
    return n(v, -168);
  }
  /**
   *  Return a new ``int176`` type for %%v%%.
   */
  static int176(v) {
    return n(v, -176);
  }
  /**
   *  Return a new ``int184`` type for %%v%%.
   */
  static int184(v) {
    return n(v, -184);
  }
  /**
   *  Return a new ``int92`` type for %%v%%.
   */
  static int192(v) {
    return n(v, -192);
  }
  /**
   *  Return a new ``int200`` type for %%v%%.
   */
  static int200(v) {
    return n(v, -200);
  }
  /**
   *  Return a new ``int208`` type for %%v%%.
   */
  static int208(v) {
    return n(v, -208);
  }
  /**
   *  Return a new ``int216`` type for %%v%%.
   */
  static int216(v) {
    return n(v, -216);
  }
  /**
   *  Return a new ``int224`` type for %%v%%.
   */
  static int224(v) {
    return n(v, -224);
  }
  /**
   *  Return a new ``int232`` type for %%v%%.
   */
  static int232(v) {
    return n(v, -232);
  }
  /**
   *  Return a new ``int240`` type for %%v%%.
   */
  static int240(v) {
    return n(v, -240);
  }
  /**
   *  Return a new ``int248`` type for %%v%%.
   */
  static int248(v) {
    return n(v, -248);
  }
  /**
   *  Return a new ``int256`` type for %%v%%.
   */
  static int256(v) {
    return n(v, -256);
  }
  /**
   *  Return a new ``int256`` type for %%v%%.
   */
  static int(v) {
    return n(v, -256);
  }
  /**
   *  Return a new ``bytes1`` type for %%v%%.
   */
  static bytes1(v) {
    return b(v, 1);
  }
  /**
   *  Return a new ``bytes2`` type for %%v%%.
   */
  static bytes2(v) {
    return b(v, 2);
  }
  /**
   *  Return a new ``bytes3`` type for %%v%%.
   */
  static bytes3(v) {
    return b(v, 3);
  }
  /**
   *  Return a new ``bytes4`` type for %%v%%.
   */
  static bytes4(v) {
    return b(v, 4);
  }
  /**
   *  Return a new ``bytes5`` type for %%v%%.
   */
  static bytes5(v) {
    return b(v, 5);
  }
  /**
   *  Return a new ``bytes6`` type for %%v%%.
   */
  static bytes6(v) {
    return b(v, 6);
  }
  /**
   *  Return a new ``bytes7`` type for %%v%%.
   */
  static bytes7(v) {
    return b(v, 7);
  }
  /**
   *  Return a new ``bytes8`` type for %%v%%.
   */
  static bytes8(v) {
    return b(v, 8);
  }
  /**
   *  Return a new ``bytes9`` type for %%v%%.
   */
  static bytes9(v) {
    return b(v, 9);
  }
  /**
   *  Return a new ``bytes10`` type for %%v%%.
   */
  static bytes10(v) {
    return b(v, 10);
  }
  /**
   *  Return a new ``bytes11`` type for %%v%%.
   */
  static bytes11(v) {
    return b(v, 11);
  }
  /**
   *  Return a new ``bytes12`` type for %%v%%.
   */
  static bytes12(v) {
    return b(v, 12);
  }
  /**
   *  Return a new ``bytes13`` type for %%v%%.
   */
  static bytes13(v) {
    return b(v, 13);
  }
  /**
   *  Return a new ``bytes14`` type for %%v%%.
   */
  static bytes14(v) {
    return b(v, 14);
  }
  /**
   *  Return a new ``bytes15`` type for %%v%%.
   */
  static bytes15(v) {
    return b(v, 15);
  }
  /**
   *  Return a new ``bytes16`` type for %%v%%.
   */
  static bytes16(v) {
    return b(v, 16);
  }
  /**
   *  Return a new ``bytes17`` type for %%v%%.
   */
  static bytes17(v) {
    return b(v, 17);
  }
  /**
   *  Return a new ``bytes18`` type for %%v%%.
   */
  static bytes18(v) {
    return b(v, 18);
  }
  /**
   *  Return a new ``bytes19`` type for %%v%%.
   */
  static bytes19(v) {
    return b(v, 19);
  }
  /**
   *  Return a new ``bytes20`` type for %%v%%.
   */
  static bytes20(v) {
    return b(v, 20);
  }
  /**
   *  Return a new ``bytes21`` type for %%v%%.
   */
  static bytes21(v) {
    return b(v, 21);
  }
  /**
   *  Return a new ``bytes22`` type for %%v%%.
   */
  static bytes22(v) {
    return b(v, 22);
  }
  /**
   *  Return a new ``bytes23`` type for %%v%%.
   */
  static bytes23(v) {
    return b(v, 23);
  }
  /**
   *  Return a new ``bytes24`` type for %%v%%.
   */
  static bytes24(v) {
    return b(v, 24);
  }
  /**
   *  Return a new ``bytes25`` type for %%v%%.
   */
  static bytes25(v) {
    return b(v, 25);
  }
  /**
   *  Return a new ``bytes26`` type for %%v%%.
   */
  static bytes26(v) {
    return b(v, 26);
  }
  /**
   *  Return a new ``bytes27`` type for %%v%%.
   */
  static bytes27(v) {
    return b(v, 27);
  }
  /**
   *  Return a new ``bytes28`` type for %%v%%.
   */
  static bytes28(v) {
    return b(v, 28);
  }
  /**
   *  Return a new ``bytes29`` type for %%v%%.
   */
  static bytes29(v) {
    return b(v, 29);
  }
  /**
   *  Return a new ``bytes30`` type for %%v%%.
   */
  static bytes30(v) {
    return b(v, 30);
  }
  /**
   *  Return a new ``bytes31`` type for %%v%%.
   */
  static bytes31(v) {
    return b(v, 31);
  }
  /**
   *  Return a new ``bytes32`` type for %%v%%.
   */
  static bytes32(v) {
    return b(v, 32);
  }
  /**
   *  Return a new ``address`` type for %%v%%.
   */
  static address(v) {
    return new _Typed(_gaurd, "address", v);
  }
  /**
   *  Return a new ``bool`` type for %%v%%.
   */
  static bool(v) {
    return new _Typed(_gaurd, "bool", !!v);
  }
  /**
   *  Return a new ``bytes`` type for %%v%%.
   */
  static bytes(v) {
    return new _Typed(_gaurd, "bytes", v);
  }
  /**
   *  Return a new ``string`` type for %%v%%.
   */
  static string(v) {
    return new _Typed(_gaurd, "string", v);
  }
  /**
   *  Return a new ``array`` type for %%v%%, allowing %%dynamic%% length.
   */
  static array(v, dynamic) {
    throw new Error("not implemented yet");
    return new _Typed(_gaurd, "array", v, dynamic);
  }
  /**
   *  Return a new ``tuple`` type for %%v%%, with the optional %%name%%.
   */
  static tuple(v, name) {
    throw new Error("not implemented yet");
    return new _Typed(_gaurd, "tuple", v, name);
  }
  /**
   *  Return a new ``uint8`` type for %%v%%.
   */
  static overrides(v) {
    return new _Typed(_gaurd, "overrides", Object.assign({}, v));
  }
  /**
   *  Returns true only if %%value%% is a [[Typed]] instance.
   */
  static isTyped(value) {
    return value && typeof value === "object" && "_typedSymbol" in value && value._typedSymbol === _typedSymbol;
  }
  /**
   *  If the value is a [[Typed]] instance, validates the underlying value
   *  and returns it, otherwise returns value directly.
   *
   *  This is useful for functions that with to accept either a [[Typed]]
   *  object or values.
   */
  static dereference(value, type) {
    if (_Typed.isTyped(value)) {
      if (value.type !== type) {
        throw new Error(`invalid type: expecetd ${type}, got ${value.type}`);
      }
      return value.value;
    }
    return value;
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/address.js
var AddressCoder = class extends Coder {
  constructor(localName) {
    super("address", "address", localName, false);
  }
  defaultValue() {
    return "0x0000000000000000000000000000000000000000";
  }
  encode(writer, _value) {
    let value = Typed.dereference(_value, "string");
    try {
      value = getAddress(value);
    } catch (error) {
      return this._throwError(error.message, _value);
    }
    return writer.writeValue(value);
  }
  decode(reader) {
    return getAddress(toBeHex(reader.readValue(), 20));
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/anonymous.js
var AnonymousCoder = class extends Coder {
  coder;
  constructor(coder2) {
    super(coder2.name, coder2.type, "_", coder2.dynamic);
    this.coder = coder2;
  }
  defaultValue() {
    return this.coder.defaultValue();
  }
  encode(writer, value) {
    return this.coder.encode(writer, value);
  }
  decode(reader) {
    return this.coder.decode(reader);
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/array.js
function pack(writer, coders, values) {
  let arrayValues = [];
  if (Array.isArray(values)) {
    arrayValues = values;
  } else if (values && typeof values === "object") {
    let unique = {};
    arrayValues = coders.map((coder2) => {
      const name = coder2.localName;
      assert(name, "cannot encode object for signature with missing names", "INVALID_ARGUMENT", { argument: "values", info: { coder: coder2 }, value: values });
      assert(!unique[name], "cannot encode object for signature with duplicate names", "INVALID_ARGUMENT", { argument: "values", info: { coder: coder2 }, value: values });
      unique[name] = true;
      return values[name];
    });
  } else {
    assertArgument(false, "invalid tuple value", "tuple", values);
  }
  assertArgument(coders.length === arrayValues.length, "types/value length mismatch", "tuple", values);
  let staticWriter = new Writer();
  let dynamicWriter = new Writer();
  let updateFuncs = [];
  coders.forEach((coder2, index) => {
    let value = arrayValues[index];
    if (coder2.dynamic) {
      let dynamicOffset = dynamicWriter.length;
      coder2.encode(dynamicWriter, value);
      let updateFunc = staticWriter.writeUpdatableValue();
      updateFuncs.push((baseOffset) => {
        updateFunc(baseOffset + dynamicOffset);
      });
    } else {
      coder2.encode(staticWriter, value);
    }
  });
  updateFuncs.forEach((func) => {
    func(staticWriter.length);
  });
  let length = writer.appendWriter(staticWriter);
  length += writer.appendWriter(dynamicWriter);
  return length;
}
function unpack(reader, coders) {
  let values = [];
  let keys = [];
  let baseReader = reader.subReader(0);
  coders.forEach((coder2) => {
    let value = null;
    if (coder2.dynamic) {
      let offset = reader.readIndex();
      let offsetReader = baseReader.subReader(offset);
      try {
        value = coder2.decode(offsetReader);
      } catch (error) {
        if (isError(error, "BUFFER_OVERRUN")) {
          throw error;
        }
        value = error;
        value.baseType = coder2.name;
        value.name = coder2.localName;
        value.type = coder2.type;
      }
    } else {
      try {
        value = coder2.decode(reader);
      } catch (error) {
        if (isError(error, "BUFFER_OVERRUN")) {
          throw error;
        }
        value = error;
        value.baseType = coder2.name;
        value.name = coder2.localName;
        value.type = coder2.type;
      }
    }
    if (value == void 0) {
      throw new Error("investigate");
    }
    values.push(value);
    keys.push(coder2.localName || null);
  });
  return Result.fromItems(values, keys);
}
var ArrayCoder = class extends Coder {
  coder;
  length;
  constructor(coder2, length, localName) {
    const type = coder2.type + "[" + (length >= 0 ? length : "") + "]";
    const dynamic = length === -1 || coder2.dynamic;
    super("array", type, localName, dynamic);
    defineProperties(this, { coder: coder2, length });
  }
  defaultValue() {
    const defaultChild = this.coder.defaultValue();
    const result = [];
    for (let i = 0; i < this.length; i++) {
      result.push(defaultChild);
    }
    return result;
  }
  encode(writer, _value) {
    const value = Typed.dereference(_value, "array");
    if (!Array.isArray(value)) {
      this._throwError("expected array value", value);
    }
    let count = this.length;
    if (count === -1) {
      count = value.length;
      writer.writeValue(value.length);
    }
    assertArgumentCount(value.length, count, "coder array" + (this.localName ? " " + this.localName : ""));
    let coders = [];
    for (let i = 0; i < value.length; i++) {
      coders.push(this.coder);
    }
    return pack(writer, coders, value);
  }
  decode(reader) {
    let count = this.length;
    if (count === -1) {
      count = reader.readIndex();
      assert(count * WordSize <= reader.dataLength, "insufficient data length", "BUFFER_OVERRUN", { buffer: reader.bytes, offset: count * WordSize, length: reader.dataLength });
    }
    let coders = [];
    for (let i = 0; i < count; i++) {
      coders.push(new AnonymousCoder(this.coder));
    }
    return unpack(reader, coders);
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/boolean.js
var BooleanCoder = class extends Coder {
  constructor(localName) {
    super("bool", "bool", localName, false);
  }
  defaultValue() {
    return false;
  }
  encode(writer, _value) {
    const value = Typed.dereference(_value, "bool");
    return writer.writeValue(value ? 1 : 0);
  }
  decode(reader) {
    return !!reader.readValue();
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/bytes.js
var DynamicBytesCoder = class extends Coder {
  constructor(type, localName) {
    super(type, type, localName, true);
  }
  defaultValue() {
    return "0x";
  }
  encode(writer, value) {
    value = getBytesCopy(value);
    let length = writer.writeValue(value.length);
    length += writer.writeBytes(value);
    return length;
  }
  decode(reader) {
    return reader.readBytes(reader.readIndex(), true);
  }
};
var BytesCoder = class extends DynamicBytesCoder {
  constructor(localName) {
    super("bytes", localName);
  }
  decode(reader) {
    return hexlify(super.decode(reader));
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/fixed-bytes.js
var FixedBytesCoder = class extends Coder {
  size;
  constructor(size, localName) {
    let name = "bytes" + String(size);
    super(name, name, localName, false);
    defineProperties(this, { size }, { size: "number" });
  }
  defaultValue() {
    return "0x0000000000000000000000000000000000000000000000000000000000000000".substring(0, 2 + this.size * 2);
  }
  encode(writer, _value) {
    let data = getBytesCopy(Typed.dereference(_value, this.type));
    if (data.length !== this.size) {
      this._throwError("incorrect data length", _value);
    }
    return writer.writeBytes(data);
  }
  decode(reader) {
    return hexlify(reader.readBytes(this.size));
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/null.js
var Empty = new Uint8Array([]);
var NullCoder = class extends Coder {
  constructor(localName) {
    super("null", "", localName, false);
  }
  defaultValue() {
    return null;
  }
  encode(writer, value) {
    if (value != null) {
      this._throwError("not null", value);
    }
    return writer.writeBytes(Empty);
  }
  decode(reader) {
    reader.readBytes(0);
    return null;
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/number.js
var BN_04 = BigInt(0);
var BN_13 = BigInt(1);
var BN_MAX_UINT256 = BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff");
var NumberCoder = class extends Coder {
  size;
  signed;
  constructor(size, signed, localName) {
    const name = (signed ? "int" : "uint") + size * 8;
    super(name, name, localName, false);
    defineProperties(this, { size, signed }, { size: "number", signed: "boolean" });
  }
  defaultValue() {
    return 0;
  }
  encode(writer, _value) {
    let value = getBigInt(Typed.dereference(_value, this.type));
    let maxUintValue = mask(BN_MAX_UINT256, WordSize * 8);
    if (this.signed) {
      let bounds = mask(maxUintValue, this.size * 8 - 1);
      if (value > bounds || value < -(bounds + BN_13)) {
        this._throwError("value out-of-bounds", _value);
      }
      value = toTwos(value, 8 * WordSize);
    } else if (value < BN_04 || value > mask(maxUintValue, this.size * 8)) {
      this._throwError("value out-of-bounds", _value);
    }
    return writer.writeValue(value);
  }
  decode(reader) {
    let value = mask(reader.readValue(), this.size * 8);
    if (this.signed) {
      value = fromTwos(value, this.size * 8);
    }
    return value;
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/string.js
var StringCoder = class extends DynamicBytesCoder {
  constructor(localName) {
    super("string", localName);
  }
  defaultValue() {
    return "";
  }
  encode(writer, _value) {
    return super.encode(writer, toUtf8Bytes(Typed.dereference(_value, "string")));
  }
  decode(reader) {
    return toUtf8String(super.decode(reader));
  }
};

// ../node_modules/ethers/lib.esm/abi/coders/tuple.js
var TupleCoder = class extends Coder {
  coders;
  constructor(coders, localName) {
    let dynamic = false;
    const types = [];
    coders.forEach((coder2) => {
      if (coder2.dynamic) {
        dynamic = true;
      }
      types.push(coder2.type);
    });
    const type = "tuple(" + types.join(",") + ")";
    super("tuple", type, localName, dynamic);
    defineProperties(this, { coders: Object.freeze(coders.slice()) });
  }
  defaultValue() {
    const values = [];
    this.coders.forEach((coder2) => {
      values.push(coder2.defaultValue());
    });
    const uniqueNames = this.coders.reduce((accum, coder2) => {
      const name = coder2.localName;
      if (name) {
        if (!accum[name]) {
          accum[name] = 0;
        }
        accum[name]++;
      }
      return accum;
    }, {});
    this.coders.forEach((coder2, index) => {
      let name = coder2.localName;
      if (!name || uniqueNames[name] !== 1) {
        return;
      }
      if (name === "length") {
        name = "_length";
      }
      if (values[name] != null) {
        return;
      }
      values[name] = values[index];
    });
    return Object.freeze(values);
  }
  encode(writer, _value) {
    const value = Typed.dereference(_value, "tuple");
    return pack(writer, this.coders, value);
  }
  decode(reader) {
    return unpack(reader, this.coders);
  }
};

// ../node_modules/ethers/lib.esm/hash/id.js
function id(value) {
  return keccak256(toUtf8Bytes(value));
}

// ../node_modules/ethers/lib.esm/hash/solidity.js
var regexBytes = new RegExp("^bytes([0-9]+)$");
var regexNumber = new RegExp("^(u?int)([0-9]*)$");
var regexArray = new RegExp("^(.*)\\[([0-9]*)\\]$");
function _pack(type, value, isArray) {
  switch (type) {
    case "address":
      if (isArray) {
        return getBytes(zeroPadValue(value, 32));
      }
      return getBytes(getAddress(value));
    case "string":
      return toUtf8Bytes(value);
    case "bytes":
      return getBytes(value);
    case "bool":
      value = !!value ? "0x01" : "0x00";
      if (isArray) {
        return getBytes(zeroPadValue(value, 32));
      }
      return getBytes(value);
  }
  let match = type.match(regexNumber);
  if (match) {
    let signed = match[1] === "int";
    let size = parseInt(match[2] || "256");
    assertArgument((!match[2] || match[2] === String(size)) && size % 8 === 0 && size !== 0 && size <= 256, "invalid number type", "type", type);
    if (isArray) {
      size = 256;
    }
    if (signed) {
      value = toTwos(value, size);
    }
    return getBytes(zeroPadValue(toBeArray(value), size / 8));
  }
  match = type.match(regexBytes);
  if (match) {
    const size = parseInt(match[1]);
    assertArgument(String(size) === match[1] && size !== 0 && size <= 32, "invalid bytes type", "type", type);
    assertArgument(dataLength(value) === size, `invalid value for ${type}`, "value", value);
    if (isArray) {
      return getBytes(zeroPadBytes(value, 32));
    }
    return value;
  }
  match = type.match(regexArray);
  if (match && Array.isArray(value)) {
    const baseType = match[1];
    const count = parseInt(match[2] || String(value.length));
    assertArgument(count === value.length, `invalid array length for ${type}`, "value", value);
    const result = [];
    value.forEach(function(value2) {
      result.push(_pack(baseType, value2, true));
    });
    return getBytes(concat(result));
  }
  assertArgument(false, "invalid type", "type", type);
}
function solidityPacked(types, values) {
  assertArgument(types.length === values.length, "wrong number of values; expected ${ types.length }", "values", values);
  const tight = [];
  types.forEach(function(type, index) {
    tight.push(_pack(type, values[index]));
  });
  return hexlify(concat(tight));
}

// ../node_modules/ethers/lib.esm/abi/fragments.js
function setify(items) {
  const result = /* @__PURE__ */ new Set();
  items.forEach((k) => result.add(k));
  return Object.freeze(result);
}
var _kwVisibDeploy = "external public payable override";
var KwVisibDeploy = setify(_kwVisibDeploy.split(" "));
var _kwVisib = "constant external internal payable private public pure view override";
var KwVisib = setify(_kwVisib.split(" "));
var _kwTypes = "constructor error event fallback function receive struct";
var KwTypes = setify(_kwTypes.split(" "));
var _kwModifiers = "calldata memory storage payable indexed";
var KwModifiers = setify(_kwModifiers.split(" "));
var _kwOther = "tuple returns";
var _keywords = [_kwTypes, _kwModifiers, _kwOther, _kwVisib].join(" ");
var Keywords = setify(_keywords.split(" "));
var SimpleTokens = {
  "(": "OPEN_PAREN",
  ")": "CLOSE_PAREN",
  "[": "OPEN_BRACKET",
  "]": "CLOSE_BRACKET",
  ",": "COMMA",
  "@": "AT"
};
var regexWhitespacePrefix = new RegExp("^(\\s*)");
var regexNumberPrefix = new RegExp("^([0-9]+)");
var regexIdPrefix = new RegExp("^([a-zA-Z$_][a-zA-Z0-9$_]*)");
var regexId = new RegExp("^([a-zA-Z$_][a-zA-Z0-9$_]*)$");
var regexType = new RegExp("^(address|bool|bytes([0-9]*)|string|u?int([0-9]*))$");
var TokenString = class _TokenString {
  #offset;
  #tokens;
  get offset() {
    return this.#offset;
  }
  get length() {
    return this.#tokens.length - this.#offset;
  }
  constructor(tokens) {
    this.#offset = 0;
    this.#tokens = tokens.slice();
  }
  clone() {
    return new _TokenString(this.#tokens);
  }
  reset() {
    this.#offset = 0;
  }
  #subTokenString(from = 0, to = 0) {
    return new _TokenString(this.#tokens.slice(from, to).map((t) => {
      return Object.freeze(Object.assign({}, t, {
        match: t.match - from,
        linkBack: t.linkBack - from,
        linkNext: t.linkNext - from
      }));
    }));
  }
  // Pops and returns the value of the next token, if it is a keyword in allowed; throws if out of tokens
  popKeyword(allowed) {
    const top = this.peek();
    if (top.type !== "KEYWORD" || !allowed.has(top.text)) {
      throw new Error(`expected keyword ${top.text}`);
    }
    return this.pop().text;
  }
  // Pops and returns the value of the next token if it is `type`; throws if out of tokens
  popType(type) {
    if (this.peek().type !== type) {
      const top = this.peek();
      throw new Error(`expected ${type}; got ${top.type} ${JSON.stringify(top.text)}`);
    }
    return this.pop().text;
  }
  // Pops and returns a "(" TOKENS ")"
  popParen() {
    const top = this.peek();
    if (top.type !== "OPEN_PAREN") {
      throw new Error("bad start");
    }
    const result = this.#subTokenString(this.#offset + 1, top.match + 1);
    this.#offset = top.match + 1;
    return result;
  }
  // Pops and returns the items within "(" ITEM1 "," ITEM2 "," ... ")"
  popParams() {
    const top = this.peek();
    if (top.type !== "OPEN_PAREN") {
      throw new Error("bad start");
    }
    const result = [];
    while (this.#offset < top.match - 1) {
      const link = this.peek().linkNext;
      result.push(this.#subTokenString(this.#offset + 1, link));
      this.#offset = link;
    }
    this.#offset = top.match + 1;
    return result;
  }
  // Returns the top Token, throwing if out of tokens
  peek() {
    if (this.#offset >= this.#tokens.length) {
      throw new Error("out-of-bounds");
    }
    return this.#tokens[this.#offset];
  }
  // Returns the next value, if it is a keyword in `allowed`
  peekKeyword(allowed) {
    const top = this.peekType("KEYWORD");
    return top != null && allowed.has(top) ? top : null;
  }
  // Returns the value of the next token if it is `type`
  peekType(type) {
    if (this.length === 0) {
      return null;
    }
    const top = this.peek();
    return top.type === type ? top.text : null;
  }
  // Returns the next token; throws if out of tokens
  pop() {
    const result = this.peek();
    this.#offset++;
    return result;
  }
  toString() {
    const tokens = [];
    for (let i = this.#offset; i < this.#tokens.length; i++) {
      const token2 = this.#tokens[i];
      tokens.push(`${token2.type}:${token2.text}`);
    }
    return `<TokenString ${tokens.join(" ")}>`;
  }
};
function lex(text) {
  const tokens = [];
  const throwError2 = (message) => {
    const token2 = offset < text.length ? JSON.stringify(text[offset]) : "$EOI";
    throw new Error(`invalid token ${token2} at ${offset}: ${message}`);
  };
  let brackets = [];
  let commas = [];
  let offset = 0;
  while (offset < text.length) {
    let cur = text.substring(offset);
    let match = cur.match(regexWhitespacePrefix);
    if (match) {
      offset += match[1].length;
      cur = text.substring(offset);
    }
    const token2 = { depth: brackets.length, linkBack: -1, linkNext: -1, match: -1, type: "", text: "", offset, value: -1 };
    tokens.push(token2);
    let type = SimpleTokens[cur[0]] || "";
    if (type) {
      token2.type = type;
      token2.text = cur[0];
      offset++;
      if (type === "OPEN_PAREN") {
        brackets.push(tokens.length - 1);
        commas.push(tokens.length - 1);
      } else if (type == "CLOSE_PAREN") {
        if (brackets.length === 0) {
          throwError2("no matching open bracket");
        }
        token2.match = brackets.pop();
        tokens[token2.match].match = tokens.length - 1;
        token2.depth--;
        token2.linkBack = commas.pop();
        tokens[token2.linkBack].linkNext = tokens.length - 1;
      } else if (type === "COMMA") {
        token2.linkBack = commas.pop();
        tokens[token2.linkBack].linkNext = tokens.length - 1;
        commas.push(tokens.length - 1);
      } else if (type === "OPEN_BRACKET") {
        token2.type = "BRACKET";
      } else if (type === "CLOSE_BRACKET") {
        let suffix = tokens.pop().text;
        if (tokens.length > 0 && tokens[tokens.length - 1].type === "NUMBER") {
          const value = tokens.pop().text;
          suffix = value + suffix;
          tokens[tokens.length - 1].value = getNumber(value);
        }
        if (tokens.length === 0 || tokens[tokens.length - 1].type !== "BRACKET") {
          throw new Error("missing opening bracket");
        }
        tokens[tokens.length - 1].text += suffix;
      }
      continue;
    }
    match = cur.match(regexIdPrefix);
    if (match) {
      token2.text = match[1];
      offset += token2.text.length;
      if (Keywords.has(token2.text)) {
        token2.type = "KEYWORD";
        continue;
      }
      if (token2.text.match(regexType)) {
        token2.type = "TYPE";
        continue;
      }
      token2.type = "ID";
      continue;
    }
    match = cur.match(regexNumberPrefix);
    if (match) {
      token2.text = match[1];
      token2.type = "NUMBER";
      offset += token2.text.length;
      continue;
    }
    throw new Error(`unexpected token ${JSON.stringify(cur[0])} at position ${offset}`);
  }
  return new TokenString(tokens.map((t) => Object.freeze(t)));
}
function allowSingle(set, allowed) {
  let included = [];
  for (const key in allowed.keys()) {
    if (set.has(key)) {
      included.push(key);
    }
  }
  if (included.length > 1) {
    throw new Error(`conflicting types: ${included.join(", ")}`);
  }
}
function consumeName(type, tokens) {
  if (tokens.peekKeyword(KwTypes)) {
    const keyword = tokens.pop().text;
    if (keyword !== type) {
      throw new Error(`expected ${type}, got ${keyword}`);
    }
  }
  return tokens.popType("ID");
}
function consumeKeywords(tokens, allowed) {
  const keywords = /* @__PURE__ */ new Set();
  while (true) {
    const keyword = tokens.peekType("KEYWORD");
    if (keyword == null || allowed && !allowed.has(keyword)) {
      break;
    }
    tokens.pop();
    if (keywords.has(keyword)) {
      throw new Error(`duplicate keywords: ${JSON.stringify(keyword)}`);
    }
    keywords.add(keyword);
  }
  return Object.freeze(keywords);
}
function consumeMutability(tokens) {
  let modifiers = consumeKeywords(tokens, KwVisib);
  allowSingle(modifiers, setify("constant payable nonpayable".split(" ")));
  allowSingle(modifiers, setify("pure view payable nonpayable".split(" ")));
  if (modifiers.has("view")) {
    return "view";
  }
  if (modifiers.has("pure")) {
    return "pure";
  }
  if (modifiers.has("payable")) {
    return "payable";
  }
  if (modifiers.has("nonpayable")) {
    return "nonpayable";
  }
  if (modifiers.has("constant")) {
    return "view";
  }
  return "nonpayable";
}
function consumeParams(tokens, allowIndexed) {
  return tokens.popParams().map((t) => ParamType.from(t, allowIndexed));
}
function consumeGas(tokens) {
  if (tokens.peekType("AT")) {
    tokens.pop();
    if (tokens.peekType("NUMBER")) {
      return getBigInt(tokens.pop().text);
    }
    throw new Error("invalid gas");
  }
  return null;
}
function consumeEoi(tokens) {
  if (tokens.length) {
    throw new Error(`unexpected tokens at offset ${tokens.offset}: ${tokens.toString()}`);
  }
}
var regexArrayType = new RegExp(/^(.*)\[([0-9]*)\]$/);
function verifyBasicType(type) {
  const match = type.match(regexType);
  assertArgument(match, "invalid type", "type", type);
  if (type === "uint") {
    return "uint256";
  }
  if (type === "int") {
    return "int256";
  }
  if (match[2]) {
    const length = parseInt(match[2]);
    assertArgument(length !== 0 && length <= 32, "invalid bytes length", "type", type);
  } else if (match[3]) {
    const size = parseInt(match[3]);
    assertArgument(size !== 0 && size <= 256 && size % 8 === 0, "invalid numeric width", "type", type);
  }
  return type;
}
var _guard3 = {};
var internal = /* @__PURE__ */ Symbol.for("_ethers_internal");
var ParamTypeInternal = "_ParamTypeInternal";
var ErrorFragmentInternal = "_ErrorInternal";
var EventFragmentInternal = "_EventInternal";
var ConstructorFragmentInternal = "_ConstructorInternal";
var FallbackFragmentInternal = "_FallbackInternal";
var FunctionFragmentInternal = "_FunctionInternal";
var StructFragmentInternal = "_StructInternal";
var ParamType = class _ParamType {
  /**
   *  The local name of the parameter (or ``""`` if unbound)
   */
  name;
  /**
   *  The fully qualified type (e.g. ``"address"``, ``"tuple(address)"``,
   *  ``"uint256[3][]"``)
   */
  type;
  /**
   *  The base type (e.g. ``"address"``, ``"tuple"``, ``"array"``)
   */
  baseType;
  /**
   *  True if the parameters is indexed.
   *
   *  For non-indexable types this is ``null``.
   */
  indexed;
  /**
   *  The components for the tuple.
   *
   *  For non-tuple types this is ``null``.
   */
  components;
  /**
   *  The array length, or ``-1`` for dynamic-lengthed arrays.
   *
   *  For non-array types this is ``null``.
   */
  arrayLength;
  /**
   *  The type of each child in the array.
   *
   *  For non-array types this is ``null``.
   */
  arrayChildren;
  /**
   *  @private
   */
  constructor(guard, name, type, baseType, indexed, components, arrayLength, arrayChildren) {
    assertPrivate(guard, _guard3, "ParamType");
    Object.defineProperty(this, internal, { value: ParamTypeInternal });
    if (components) {
      components = Object.freeze(components.slice());
    }
    if (baseType === "array") {
      if (arrayLength == null || arrayChildren == null) {
        throw new Error("");
      }
    } else if (arrayLength != null || arrayChildren != null) {
      throw new Error("");
    }
    if (baseType === "tuple") {
      if (components == null) {
        throw new Error("");
      }
    } else if (components != null) {
      throw new Error("");
    }
    defineProperties(this, {
      name,
      type,
      baseType,
      indexed,
      components,
      arrayLength,
      arrayChildren
    });
  }
  /**
   *  Return a string representation of this type.
   *
   *  For example,
   *
   *  ``sighash" => "(uint256,address)"``
   *
   *  ``"minimal" => "tuple(uint256,address) indexed"``
   *
   *  ``"full" => "tuple(uint256 foo, address bar) indexed baz"``
   */
  format(format) {
    if (format == null) {
      format = "sighash";
    }
    if (format === "json") {
      const name = this.name || "";
      if (this.isArray()) {
        const result3 = JSON.parse(this.arrayChildren.format("json"));
        result3.name = name;
        result3.type += `[${this.arrayLength < 0 ? "" : String(this.arrayLength)}]`;
        return JSON.stringify(result3);
      }
      const result2 = {
        type: this.baseType === "tuple" ? "tuple" : this.type,
        name
      };
      if (typeof this.indexed === "boolean") {
        result2.indexed = this.indexed;
      }
      if (this.isTuple()) {
        result2.components = this.components.map((c) => JSON.parse(c.format(format)));
      }
      return JSON.stringify(result2);
    }
    let result = "";
    if (this.isArray()) {
      result += this.arrayChildren.format(format);
      result += `[${this.arrayLength < 0 ? "" : String(this.arrayLength)}]`;
    } else {
      if (this.isTuple()) {
        result += "(" + this.components.map((comp) => comp.format(format)).join(format === "full" ? ", " : ",") + ")";
      } else {
        result += this.type;
      }
    }
    if (format !== "sighash") {
      if (this.indexed === true) {
        result += " indexed";
      }
      if (format === "full" && this.name) {
        result += " " + this.name;
      }
    }
    return result;
  }
  /**
   *  Returns true if %%this%% is an Array type.
   *
   *  This provides a type gaurd ensuring that [[arrayChildren]]
   *  and [[arrayLength]] are non-null.
   */
  isArray() {
    return this.baseType === "array";
  }
  /**
   *  Returns true if %%this%% is a Tuple type.
   *
   *  This provides a type gaurd ensuring that [[components]]
   *  is non-null.
   */
  isTuple() {
    return this.baseType === "tuple";
  }
  /**
   *  Returns true if %%this%% is an Indexable type.
   *
   *  This provides a type gaurd ensuring that [[indexed]]
   *  is non-null.
   */
  isIndexable() {
    return this.indexed != null;
  }
  /**
   *  Walks the **ParamType** with %%value%%, calling %%process%%
   *  on each type, destructing the %%value%% recursively.
   */
  walk(value, process) {
    if (this.isArray()) {
      if (!Array.isArray(value)) {
        throw new Error("invalid array value");
      }
      if (this.arrayLength !== -1 && value.length !== this.arrayLength) {
        throw new Error("array is wrong length");
      }
      const _this = this;
      return value.map((v) => _this.arrayChildren.walk(v, process));
    }
    if (this.isTuple()) {
      if (!Array.isArray(value)) {
        throw new Error("invalid tuple value");
      }
      if (value.length !== this.components.length) {
        throw new Error("array is wrong length");
      }
      const _this = this;
      return value.map((v, i) => _this.components[i].walk(v, process));
    }
    return process(this.type, value);
  }
  #walkAsync(promises, value, process, setValue) {
    if (this.isArray()) {
      if (!Array.isArray(value)) {
        throw new Error("invalid array value");
      }
      if (this.arrayLength !== -1 && value.length !== this.arrayLength) {
        throw new Error("array is wrong length");
      }
      const childType = this.arrayChildren;
      const result2 = value.slice();
      result2.forEach((value2, index) => {
        childType.#walkAsync(promises, value2, process, (value3) => {
          result2[index] = value3;
        });
      });
      setValue(result2);
      return;
    }
    if (this.isTuple()) {
      const components = this.components;
      let result2;
      if (Array.isArray(value)) {
        result2 = value.slice();
      } else {
        if (value == null || typeof value !== "object") {
          throw new Error("invalid tuple value");
        }
        result2 = components.map((param) => {
          if (!param.name) {
            throw new Error("cannot use object value with unnamed components");
          }
          if (!(param.name in value)) {
            throw new Error(`missing value for component ${param.name}`);
          }
          return value[param.name];
        });
      }
      if (result2.length !== this.components.length) {
        throw new Error("array is wrong length");
      }
      result2.forEach((value2, index) => {
        components[index].#walkAsync(promises, value2, process, (value3) => {
          result2[index] = value3;
        });
      });
      setValue(result2);
      return;
    }
    const result = process(this.type, value);
    if (result.then) {
      promises.push((async function() {
        setValue(await result);
      })());
    } else {
      setValue(result);
    }
  }
  /**
   *  Walks the **ParamType** with %%value%%, asynchronously calling
   *  %%process%% on each type, destructing the %%value%% recursively.
   *
   *  This can be used to resolve ENS names by walking and resolving each
   *  ``"address"`` type.
   */
  async walkAsync(value, process) {
    const promises = [];
    const result = [value];
    this.#walkAsync(promises, value, process, (value2) => {
      result[0] = value2;
    });
    if (promises.length) {
      await Promise.all(promises);
    }
    return result[0];
  }
  /**
   *  Creates a new **ParamType** for %%obj%%.
   *
   *  If %%allowIndexed%% then the ``indexed`` keyword is permitted,
   *  otherwise the ``indexed`` keyword will throw an error.
   */
  static from(obj, allowIndexed) {
    if (_ParamType.isParamType(obj)) {
      return obj;
    }
    if (typeof obj === "string") {
      try {
        return _ParamType.from(lex(obj), allowIndexed);
      } catch (error) {
        assertArgument(false, "invalid param type", "obj", obj);
      }
    } else if (obj instanceof TokenString) {
      let type2 = "", baseType = "";
      let comps = null;
      if (consumeKeywords(obj, setify(["tuple"])).has("tuple") || obj.peekType("OPEN_PAREN")) {
        baseType = "tuple";
        comps = obj.popParams().map((t) => _ParamType.from(t));
        type2 = `tuple(${comps.map((c) => c.format()).join(",")})`;
      } else {
        type2 = verifyBasicType(obj.popType("TYPE"));
        baseType = type2;
      }
      let arrayChildren = null;
      let arrayLength = null;
      while (obj.length && obj.peekType("BRACKET")) {
        const bracket = obj.pop();
        arrayChildren = new _ParamType(_guard3, "", type2, baseType, null, comps, arrayLength, arrayChildren);
        arrayLength = bracket.value;
        type2 += bracket.text;
        baseType = "array";
        comps = null;
      }
      let indexed2 = null;
      const keywords = consumeKeywords(obj, KwModifiers);
      if (keywords.has("indexed")) {
        if (!allowIndexed) {
          throw new Error("");
        }
        indexed2 = true;
      }
      const name2 = obj.peekType("ID") ? obj.pop().text : "";
      if (obj.length) {
        throw new Error("leftover tokens");
      }
      return new _ParamType(_guard3, name2, type2, baseType, indexed2, comps, arrayLength, arrayChildren);
    }
    const name = obj.name;
    assertArgument(!name || typeof name === "string" && name.match(regexId), "invalid name", "obj.name", name);
    let indexed = obj.indexed;
    if (indexed != null) {
      assertArgument(allowIndexed, "parameter cannot be indexed", "obj.indexed", obj.indexed);
      indexed = !!indexed;
    }
    let type = obj.type;
    let arrayMatch = type.match(regexArrayType);
    if (arrayMatch) {
      const arrayLength = parseInt(arrayMatch[2] || "-1");
      const arrayChildren = _ParamType.from({
        type: arrayMatch[1],
        components: obj.components
      });
      return new _ParamType(_guard3, name || "", type, "array", indexed, null, arrayLength, arrayChildren);
    }
    if (type === "tuple" || type.startsWith(
      "tuple("
      /* fix: ) */
    ) || type.startsWith(
      "("
      /* fix: ) */
    )) {
      const comps = obj.components != null ? obj.components.map((c) => _ParamType.from(c)) : null;
      const tuple = new _ParamType(_guard3, name || "", type, "tuple", indexed, comps, null, null);
      return tuple;
    }
    type = verifyBasicType(obj.type);
    return new _ParamType(_guard3, name || "", type, type, indexed, null, null, null);
  }
  /**
   *  Returns true if %%value%% is a **ParamType**.
   */
  static isParamType(value) {
    return value && value[internal] === ParamTypeInternal;
  }
};
var Fragment = class _Fragment {
  /**
   *  The type of the fragment.
   */
  type;
  /**
   *  The inputs for the fragment.
   */
  inputs;
  /**
   *  @private
   */
  constructor(guard, type, inputs) {
    assertPrivate(guard, _guard3, "Fragment");
    inputs = Object.freeze(inputs.slice());
    defineProperties(this, { type, inputs });
  }
  /**
   *  Creates a new **Fragment** for %%obj%%, wich can be any supported
   *  ABI frgament type.
   */
  static from(obj) {
    if (typeof obj === "string") {
      try {
        _Fragment.from(JSON.parse(obj));
      } catch (e) {
      }
      return _Fragment.from(lex(obj));
    }
    if (obj instanceof TokenString) {
      const type = obj.peekKeyword(KwTypes);
      switch (type) {
        case "constructor":
          return ConstructorFragment.from(obj);
        case "error":
          return ErrorFragment.from(obj);
        case "event":
          return EventFragment.from(obj);
        case "fallback":
        case "receive":
          return FallbackFragment.from(obj);
        case "function":
          return FunctionFragment.from(obj);
        case "struct":
          return StructFragment.from(obj);
      }
    } else if (typeof obj === "object") {
      switch (obj.type) {
        case "constructor":
          return ConstructorFragment.from(obj);
        case "error":
          return ErrorFragment.from(obj);
        case "event":
          return EventFragment.from(obj);
        case "fallback":
        case "receive":
          return FallbackFragment.from(obj);
        case "function":
          return FunctionFragment.from(obj);
        case "struct":
          return StructFragment.from(obj);
      }
      assert(false, `unsupported type: ${obj.type}`, "UNSUPPORTED_OPERATION", {
        operation: "Fragment.from"
      });
    }
    assertArgument(false, "unsupported frgament object", "obj", obj);
  }
  /**
   *  Returns true if %%value%% is a [[ConstructorFragment]].
   */
  static isConstructor(value) {
    return ConstructorFragment.isFragment(value);
  }
  /**
   *  Returns true if %%value%% is an [[ErrorFragment]].
   */
  static isError(value) {
    return ErrorFragment.isFragment(value);
  }
  /**
   *  Returns true if %%value%% is an [[EventFragment]].
   */
  static isEvent(value) {
    return EventFragment.isFragment(value);
  }
  /**
   *  Returns true if %%value%% is a [[FunctionFragment]].
   */
  static isFunction(value) {
    return FunctionFragment.isFragment(value);
  }
  /**
   *  Returns true if %%value%% is a [[StructFragment]].
   */
  static isStruct(value) {
    return StructFragment.isFragment(value);
  }
};
var NamedFragment = class extends Fragment {
  /**
   *  The name of the fragment.
   */
  name;
  /**
   *  @private
   */
  constructor(guard, type, name, inputs) {
    super(guard, type, inputs);
    assertArgument(typeof name === "string" && name.match(regexId), "invalid identifier", "name", name);
    inputs = Object.freeze(inputs.slice());
    defineProperties(this, { name });
  }
};
function joinParams(format, params) {
  return "(" + params.map((p) => p.format(format)).join(format === "full" ? ", " : ",") + ")";
}
var ErrorFragment = class _ErrorFragment extends NamedFragment {
  /**
   *  @private
   */
  constructor(guard, name, inputs) {
    super(guard, "error", name, inputs);
    Object.defineProperty(this, internal, { value: ErrorFragmentInternal });
  }
  /**
   *  The Custom Error selector.
   */
  get selector() {
    return id(this.format("sighash")).substring(0, 10);
  }
  /**
   *  Returns a string representation of this fragment as %%format%%.
   */
  format(format) {
    if (format == null) {
      format = "sighash";
    }
    if (format === "json") {
      return JSON.stringify({
        type: "error",
        name: this.name,
        inputs: this.inputs.map((input) => JSON.parse(input.format(format)))
      });
    }
    const result = [];
    if (format !== "sighash") {
      result.push("error");
    }
    result.push(this.name + joinParams(format, this.inputs));
    return result.join(" ");
  }
  /**
   *  Returns a new **ErrorFragment** for %%obj%%.
   */
  static from(obj) {
    if (_ErrorFragment.isFragment(obj)) {
      return obj;
    }
    if (typeof obj === "string") {
      return _ErrorFragment.from(lex(obj));
    } else if (obj instanceof TokenString) {
      const name = consumeName("error", obj);
      const inputs = consumeParams(obj);
      consumeEoi(obj);
      return new _ErrorFragment(_guard3, name, inputs);
    }
    return new _ErrorFragment(_guard3, obj.name, obj.inputs ? obj.inputs.map(ParamType.from) : []);
  }
  /**
   *  Returns ``true`` and provides a type guard if %%value%% is an
   *  **ErrorFragment**.
   */
  static isFragment(value) {
    return value && value[internal] === ErrorFragmentInternal;
  }
};
var EventFragment = class _EventFragment extends NamedFragment {
  /**
   *  Whether this event is anonymous.
   */
  anonymous;
  /**
   *  @private
   */
  constructor(guard, name, inputs, anonymous) {
    super(guard, "event", name, inputs);
    Object.defineProperty(this, internal, { value: EventFragmentInternal });
    defineProperties(this, { anonymous });
  }
  /**
   *  The Event topic hash.
   */
  get topicHash() {
    return id(this.format("sighash"));
  }
  /**
   *  Returns a string representation of this event as %%format%%.
   */
  format(format) {
    if (format == null) {
      format = "sighash";
    }
    if (format === "json") {
      return JSON.stringify({
        type: "event",
        anonymous: this.anonymous,
        name: this.name,
        inputs: this.inputs.map((i) => JSON.parse(i.format(format)))
      });
    }
    const result = [];
    if (format !== "sighash") {
      result.push("event");
    }
    result.push(this.name + joinParams(format, this.inputs));
    if (format !== "sighash" && this.anonymous) {
      result.push("anonymous");
    }
    return result.join(" ");
  }
  /**
   *  Return the topic hash for an event with %%name%% and %%params%%.
   */
  static getTopicHash(name, params) {
    params = (params || []).map((p) => ParamType.from(p));
    const fragment = new _EventFragment(_guard3, name, params, false);
    return fragment.topicHash;
  }
  /**
   *  Returns a new **EventFragment** for %%obj%%.
   */
  static from(obj) {
    if (_EventFragment.isFragment(obj)) {
      return obj;
    }
    if (typeof obj === "string") {
      try {
        return _EventFragment.from(lex(obj));
      } catch (error) {
        assertArgument(false, "invalid event fragment", "obj", obj);
      }
    } else if (obj instanceof TokenString) {
      const name = consumeName("event", obj);
      const inputs = consumeParams(obj, true);
      const anonymous = !!consumeKeywords(obj, setify(["anonymous"])).has("anonymous");
      consumeEoi(obj);
      return new _EventFragment(_guard3, name, inputs, anonymous);
    }
    return new _EventFragment(_guard3, obj.name, obj.inputs ? obj.inputs.map((p) => ParamType.from(p, true)) : [], !!obj.anonymous);
  }
  /**
   *  Returns ``true`` and provides a type guard if %%value%% is an
   *  **EventFragment**.
   */
  static isFragment(value) {
    return value && value[internal] === EventFragmentInternal;
  }
};
var ConstructorFragment = class _ConstructorFragment extends Fragment {
  /**
   *  Whether the constructor can receive an endowment.
   */
  payable;
  /**
   *  The recommended gas limit for deployment or ``null``.
   */
  gas;
  /**
   *  @private
   */
  constructor(guard, type, inputs, payable, gas) {
    super(guard, type, inputs);
    Object.defineProperty(this, internal, { value: ConstructorFragmentInternal });
    defineProperties(this, { payable, gas });
  }
  /**
   *  Returns a string representation of this constructor as %%format%%.
   */
  format(format) {
    assert(format != null && format !== "sighash", "cannot format a constructor for sighash", "UNSUPPORTED_OPERATION", { operation: "format(sighash)" });
    if (format === "json") {
      return JSON.stringify({
        type: "constructor",
        stateMutability: this.payable ? "payable" : "undefined",
        payable: this.payable,
        gas: this.gas != null ? this.gas : void 0,
        inputs: this.inputs.map((i) => JSON.parse(i.format(format)))
      });
    }
    const result = [`constructor${joinParams(format, this.inputs)}`];
    if (this.payable) {
      result.push("payable");
    }
    if (this.gas != null) {
      result.push(`@${this.gas.toString()}`);
    }
    return result.join(" ");
  }
  /**
   *  Returns a new **ConstructorFragment** for %%obj%%.
   */
  static from(obj) {
    if (_ConstructorFragment.isFragment(obj)) {
      return obj;
    }
    if (typeof obj === "string") {
      try {
        return _ConstructorFragment.from(lex(obj));
      } catch (error) {
        assertArgument(false, "invalid constuctor fragment", "obj", obj);
      }
    } else if (obj instanceof TokenString) {
      consumeKeywords(obj, setify(["constructor"]));
      const inputs = consumeParams(obj);
      const payable = !!consumeKeywords(obj, KwVisibDeploy).has("payable");
      const gas = consumeGas(obj);
      consumeEoi(obj);
      return new _ConstructorFragment(_guard3, "constructor", inputs, payable, gas);
    }
    return new _ConstructorFragment(_guard3, "constructor", obj.inputs ? obj.inputs.map(ParamType.from) : [], !!obj.payable, obj.gas != null ? obj.gas : null);
  }
  /**
   *  Returns ``true`` and provides a type guard if %%value%% is a
   *  **ConstructorFragment**.
   */
  static isFragment(value) {
    return value && value[internal] === ConstructorFragmentInternal;
  }
};
var FallbackFragment = class _FallbackFragment extends Fragment {
  /**
   *  If the function can be sent value during invocation.
   */
  payable;
  constructor(guard, inputs, payable) {
    super(guard, "fallback", inputs);
    Object.defineProperty(this, internal, { value: FallbackFragmentInternal });
    defineProperties(this, { payable });
  }
  /**
   *  Returns a string representation of this fallback as %%format%%.
   */
  format(format) {
    const type = this.inputs.length === 0 ? "receive" : "fallback";
    if (format === "json") {
      const stateMutability = this.payable ? "payable" : "nonpayable";
      return JSON.stringify({ type, stateMutability });
    }
    return `${type}()${this.payable ? " payable" : ""}`;
  }
  /**
   *  Returns a new **FallbackFragment** for %%obj%%.
   */
  static from(obj) {
    if (_FallbackFragment.isFragment(obj)) {
      return obj;
    }
    if (typeof obj === "string") {
      try {
        return _FallbackFragment.from(lex(obj));
      } catch (error) {
        assertArgument(false, "invalid fallback fragment", "obj", obj);
      }
    } else if (obj instanceof TokenString) {
      const errorObj = obj.toString();
      const topIsValid = obj.peekKeyword(setify(["fallback", "receive"]));
      assertArgument(topIsValid, "type must be fallback or receive", "obj", errorObj);
      const type = obj.popKeyword(setify(["fallback", "receive"]));
      if (type === "receive") {
        const inputs2 = consumeParams(obj);
        assertArgument(inputs2.length === 0, `receive cannot have arguments`, "obj.inputs", inputs2);
        consumeKeywords(obj, setify(["payable"]));
        consumeEoi(obj);
        return new _FallbackFragment(_guard3, [], true);
      }
      let inputs = consumeParams(obj);
      if (inputs.length) {
        assertArgument(inputs.length === 1 && inputs[0].type === "bytes", "invalid fallback inputs", "obj.inputs", inputs.map((i) => i.format("minimal")).join(", "));
      } else {
        inputs = [ParamType.from("bytes")];
      }
      const mutability = consumeMutability(obj);
      assertArgument(mutability === "nonpayable" || mutability === "payable", "fallback cannot be constants", "obj.stateMutability", mutability);
      if (consumeKeywords(obj, setify(["returns"])).has("returns")) {
        const outputs = consumeParams(obj);
        assertArgument(outputs.length === 1 && outputs[0].type === "bytes", "invalid fallback outputs", "obj.outputs", outputs.map((i) => i.format("minimal")).join(", "));
      }
      consumeEoi(obj);
      return new _FallbackFragment(_guard3, inputs, mutability === "payable");
    }
    if (obj.type === "receive") {
      return new _FallbackFragment(_guard3, [], true);
    }
    if (obj.type === "fallback") {
      const inputs = [ParamType.from("bytes")];
      const payable = obj.stateMutability === "payable";
      return new _FallbackFragment(_guard3, inputs, payable);
    }
    assertArgument(false, "invalid fallback description", "obj", obj);
  }
  /**
   *  Returns ``true`` and provides a type guard if %%value%% is a
   *  **FallbackFragment**.
   */
  static isFragment(value) {
    return value && value[internal] === FallbackFragmentInternal;
  }
};
var FunctionFragment = class _FunctionFragment extends NamedFragment {
  /**
   *  If the function is constant (e.g. ``pure`` or ``view`` functions).
   */
  constant;
  /**
   *  The returned types for the result of calling this function.
   */
  outputs;
  /**
   *  The state mutability (e.g. ``payable``, ``nonpayable``, ``view``
   *  or ``pure``)
   */
  stateMutability;
  /**
   *  If the function can be sent value during invocation.
   */
  payable;
  /**
   *  The recommended gas limit to send when calling this function.
   */
  gas;
  /**
   *  @private
   */
  constructor(guard, name, stateMutability, inputs, outputs, gas) {
    super(guard, "function", name, inputs);
    Object.defineProperty(this, internal, { value: FunctionFragmentInternal });
    outputs = Object.freeze(outputs.slice());
    const constant = stateMutability === "view" || stateMutability === "pure";
    const payable = stateMutability === "payable";
    defineProperties(this, { constant, gas, outputs, payable, stateMutability });
  }
  /**
   *  The Function selector.
   */
  get selector() {
    return id(this.format("sighash")).substring(0, 10);
  }
  /**
   *  Returns a string representation of this function as %%format%%.
   */
  format(format) {
    if (format == null) {
      format = "sighash";
    }
    if (format === "json") {
      return JSON.stringify({
        type: "function",
        name: this.name,
        constant: this.constant,
        stateMutability: this.stateMutability !== "nonpayable" ? this.stateMutability : void 0,
        payable: this.payable,
        gas: this.gas != null ? this.gas : void 0,
        inputs: this.inputs.map((i) => JSON.parse(i.format(format))),
        outputs: this.outputs.map((o) => JSON.parse(o.format(format)))
      });
    }
    const result = [];
    if (format !== "sighash") {
      result.push("function");
    }
    result.push(this.name + joinParams(format, this.inputs));
    if (format !== "sighash") {
      if (this.stateMutability !== "nonpayable") {
        result.push(this.stateMutability);
      }
      if (this.outputs && this.outputs.length) {
        result.push("returns");
        result.push(joinParams(format, this.outputs));
      }
      if (this.gas != null) {
        result.push(`@${this.gas.toString()}`);
      }
    }
    return result.join(" ");
  }
  /**
   *  Return the selector for a function with %%name%% and %%params%%.
   */
  static getSelector(name, params) {
    params = (params || []).map((p) => ParamType.from(p));
    const fragment = new _FunctionFragment(_guard3, name, "view", params, [], null);
    return fragment.selector;
  }
  /**
   *  Returns a new **FunctionFragment** for %%obj%%.
   */
  static from(obj) {
    if (_FunctionFragment.isFragment(obj)) {
      return obj;
    }
    if (typeof obj === "string") {
      try {
        return _FunctionFragment.from(lex(obj));
      } catch (error) {
        assertArgument(false, "invalid function fragment", "obj", obj);
      }
    } else if (obj instanceof TokenString) {
      const name = consumeName("function", obj);
      const inputs = consumeParams(obj);
      const mutability = consumeMutability(obj);
      let outputs = [];
      if (consumeKeywords(obj, setify(["returns"])).has("returns")) {
        outputs = consumeParams(obj);
      }
      const gas = consumeGas(obj);
      consumeEoi(obj);
      return new _FunctionFragment(_guard3, name, mutability, inputs, outputs, gas);
    }
    let stateMutability = obj.stateMutability;
    if (stateMutability == null) {
      stateMutability = "payable";
      if (typeof obj.constant === "boolean") {
        stateMutability = "view";
        if (!obj.constant) {
          stateMutability = "payable";
          if (typeof obj.payable === "boolean" && !obj.payable) {
            stateMutability = "nonpayable";
          }
        }
      } else if (typeof obj.payable === "boolean" && !obj.payable) {
        stateMutability = "nonpayable";
      }
    }
    return new _FunctionFragment(_guard3, obj.name, stateMutability, obj.inputs ? obj.inputs.map(ParamType.from) : [], obj.outputs ? obj.outputs.map(ParamType.from) : [], obj.gas != null ? obj.gas : null);
  }
  /**
   *  Returns ``true`` and provides a type guard if %%value%% is a
   *  **FunctionFragment**.
   */
  static isFragment(value) {
    return value && value[internal] === FunctionFragmentInternal;
  }
};
var StructFragment = class _StructFragment extends NamedFragment {
  /**
   *  @private
   */
  constructor(guard, name, inputs) {
    super(guard, "struct", name, inputs);
    Object.defineProperty(this, internal, { value: StructFragmentInternal });
  }
  /**
   *  Returns a string representation of this struct as %%format%%.
   */
  format() {
    throw new Error("@TODO");
  }
  /**
   *  Returns a new **StructFragment** for %%obj%%.
   */
  static from(obj) {
    if (typeof obj === "string") {
      try {
        return _StructFragment.from(lex(obj));
      } catch (error) {
        assertArgument(false, "invalid struct fragment", "obj", obj);
      }
    } else if (obj instanceof TokenString) {
      const name = consumeName("struct", obj);
      const inputs = consumeParams(obj);
      consumeEoi(obj);
      return new _StructFragment(_guard3, name, inputs);
    }
    return new _StructFragment(_guard3, obj.name, obj.inputs ? obj.inputs.map(ParamType.from) : []);
  }
  // @TODO: fix this return type
  /**
   *  Returns ``true`` and provides a type guard if %%value%% is a
   *  **StructFragment**.
   */
  static isFragment(value) {
    return value && value[internal] === StructFragmentInternal;
  }
};

// ../node_modules/ethers/lib.esm/abi/abi-coder.js
var PanicReasons = /* @__PURE__ */ new Map();
PanicReasons.set(0, "GENERIC_PANIC");
PanicReasons.set(1, "ASSERT_FALSE");
PanicReasons.set(17, "OVERFLOW");
PanicReasons.set(18, "DIVIDE_BY_ZERO");
PanicReasons.set(33, "ENUM_RANGE_ERROR");
PanicReasons.set(34, "BAD_STORAGE_DATA");
PanicReasons.set(49, "STACK_UNDERFLOW");
PanicReasons.set(50, "ARRAY_RANGE_ERROR");
PanicReasons.set(65, "OUT_OF_MEMORY");
PanicReasons.set(81, "UNINITIALIZED_FUNCTION_CALL");
var paramTypeBytes = new RegExp(/^bytes([0-9]*)$/);
var paramTypeNumber = new RegExp(/^(u?int)([0-9]*)$/);
var defaultCoder = null;
var defaultMaxInflation = 1024;
function getBuiltinCallException(action, tx, data, abiCoder) {
  let message = "missing revert data";
  let reason = null;
  const invocation = null;
  let revert = null;
  if (data) {
    message = "execution reverted";
    const bytes2 = getBytes(data);
    data = hexlify(data);
    if (bytes2.length === 0) {
      message += " (no data present; likely require(false) occurred";
      reason = "require(false)";
    } else if (bytes2.length % 32 !== 4) {
      message += " (could not decode reason; invalid data length)";
    } else if (hexlify(bytes2.slice(0, 4)) === "0x08c379a0") {
      try {
        reason = abiCoder.decode(["string"], bytes2.slice(4))[0];
        revert = {
          signature: "Error(string)",
          name: "Error",
          args: [reason]
        };
        message += `: ${JSON.stringify(reason)}`;
      } catch (error) {
        message += " (could not decode reason; invalid string data)";
      }
    } else if (hexlify(bytes2.slice(0, 4)) === "0x4e487b71") {
      try {
        const code = Number(abiCoder.decode(["uint256"], bytes2.slice(4))[0]);
        revert = {
          signature: "Panic(uint256)",
          name: "Panic",
          args: [code]
        };
        reason = `Panic due to ${PanicReasons.get(code) || "UNKNOWN"}(${code})`;
        message += `: ${reason}`;
      } catch (error) {
        message += " (could not decode panic code)";
      }
    } else {
      message += " (unknown custom error)";
    }
  }
  const transaction = {
    to: tx.to ? getAddress(tx.to) : null,
    data: tx.data || "0x"
  };
  if (tx.from) {
    transaction.from = getAddress(tx.from);
  }
  return makeError(message, "CALL_EXCEPTION", {
    action,
    data,
    reason,
    transaction,
    invocation,
    revert
  });
}
var AbiCoder = class _AbiCoder {
  #getCoder(param) {
    if (param.isArray()) {
      return new ArrayCoder(this.#getCoder(param.arrayChildren), param.arrayLength, param.name);
    }
    if (param.isTuple()) {
      return new TupleCoder(param.components.map((c) => this.#getCoder(c)), param.name);
    }
    switch (param.baseType) {
      case "address":
        return new AddressCoder(param.name);
      case "bool":
        return new BooleanCoder(param.name);
      case "string":
        return new StringCoder(param.name);
      case "bytes":
        return new BytesCoder(param.name);
      case "":
        return new NullCoder(param.name);
    }
    let match = param.type.match(paramTypeNumber);
    if (match) {
      let size = parseInt(match[2] || "256");
      assertArgument(size !== 0 && size <= 256 && size % 8 === 0, "invalid " + match[1] + " bit length", "param", param);
      return new NumberCoder(size / 8, match[1] === "int", param.name);
    }
    match = param.type.match(paramTypeBytes);
    if (match) {
      let size = parseInt(match[1]);
      assertArgument(size !== 0 && size <= 32, "invalid bytes length", "param", param);
      return new FixedBytesCoder(size, param.name);
    }
    assertArgument(false, "invalid type", "type", param.type);
  }
  /**
   *  Get the default values for the given %%types%%.
   *
   *  For example, a ``uint`` is by default ``0`` and ``bool``
   *  is by default ``false``.
   */
  getDefaultValue(types) {
    const coders = types.map((type) => this.#getCoder(ParamType.from(type)));
    const coder2 = new TupleCoder(coders, "_");
    return coder2.defaultValue();
  }
  /**
   *  Encode the %%values%% as the %%types%% into ABI data.
   *
   *  @returns DataHexstring
   */
  encode(types, values) {
    assertArgumentCount(values.length, types.length, "types/values length mismatch");
    const coders = types.map((type) => this.#getCoder(ParamType.from(type)));
    const coder2 = new TupleCoder(coders, "_");
    const writer = new Writer();
    coder2.encode(writer, values);
    return writer.data;
  }
  /**
   *  Decode the ABI %%data%% as the %%types%% into values.
   *
   *  If %%loose%% decoding is enabled, then strict padding is
   *  not enforced. Some older versions of Solidity incorrectly
   *  padded event data emitted from ``external`` functions.
   */
  decode(types, data, loose) {
    const coders = types.map((type) => this.#getCoder(ParamType.from(type)));
    const coder2 = new TupleCoder(coders, "_");
    return coder2.decode(new Reader(data, loose, defaultMaxInflation));
  }
  static _setDefaultMaxInflation(value) {
    assertArgument(typeof value === "number" && Number.isInteger(value), "invalid defaultMaxInflation factor", "value", value);
    defaultMaxInflation = value;
  }
  /**
   *  Returns the shared singleton instance of a default [[AbiCoder]].
   *
   *  On the first call, the instance is created internally.
   */
  static defaultAbiCoder() {
    if (defaultCoder == null) {
      defaultCoder = new _AbiCoder();
    }
    return defaultCoder;
  }
  /**
   *  Returns an ethers-compatible [[CallExceptionError]] Error for the given
   *  result %%data%% for the [[CallExceptionAction]] %%action%% against
   *  the Transaction %%tx%%.
   */
  static getBuiltinCallException(action, tx, data) {
    return getBuiltinCallException(action, tx, data, _AbiCoder.defaultAbiCoder());
  }
};

// ../node_modules/ethers/lib.esm/abi/interface.js
var LogDescription = class {
  /**
   *  The matching fragment for the ``topic0``.
   */
  fragment;
  /**
   *  The name of the Event.
   */
  name;
  /**
   *  The full Event signature.
   */
  signature;
  /**
   *  The topic hash for the Event.
   */
  topic;
  /**
   *  The arguments passed into the Event with ``emit``.
   */
  args;
  /**
   *  @_ignore:
   */
  constructor(fragment, topic, args) {
    const name = fragment.name, signature = fragment.format();
    defineProperties(this, {
      fragment,
      name,
      signature,
      topic,
      args
    });
  }
};
var TransactionDescription = class {
  /**
   *  The matching fragment from the transaction ``data``.
   */
  fragment;
  /**
   *  The name of the Function from the transaction ``data``.
   */
  name;
  /**
   *  The arguments passed to the Function from the transaction ``data``.
   */
  args;
  /**
   *  The full Function signature from the transaction ``data``.
   */
  signature;
  /**
   *  The selector for the Function from the transaction ``data``.
   */
  selector;
  /**
   *  The ``value`` (in wei) from the transaction.
   */
  value;
  /**
   *  @_ignore:
   */
  constructor(fragment, selector, args, value) {
    const name = fragment.name, signature = fragment.format();
    defineProperties(this, {
      fragment,
      name,
      args,
      signature,
      selector,
      value
    });
  }
};
var ErrorDescription = class {
  /**
   *  The matching fragment.
   */
  fragment;
  /**
   *  The name of the Error.
   */
  name;
  /**
   *  The arguments passed to the Error with ``revert``.
   */
  args;
  /**
   *  The full Error signature.
   */
  signature;
  /**
   *  The selector for the Error.
   */
  selector;
  /**
   *  @_ignore:
   */
  constructor(fragment, selector, args) {
    const name = fragment.name, signature = fragment.format();
    defineProperties(this, {
      fragment,
      name,
      args,
      signature,
      selector
    });
  }
};
var Indexed = class {
  /**
   *  The ``keccak256`` of the value logged.
   */
  hash;
  /**
   *  @_ignore:
   */
  _isIndexed;
  /**
   *  Returns ``true`` if %%value%% is an **Indexed**.
   *
   *  This provides a Type Guard for property access.
   */
  static isIndexed(value) {
    return !!(value && value._isIndexed);
  }
  /**
   *  @_ignore:
   */
  constructor(hash) {
    defineProperties(this, { hash, _isIndexed: true });
  }
};
var PanicReasons2 = {
  "0": "generic panic",
  "1": "assert(false)",
  "17": "arithmetic overflow",
  "18": "division or modulo by zero",
  "33": "enum overflow",
  "34": "invalid encoded storage byte array accessed",
  "49": "out-of-bounds array access; popping on an empty array",
  "50": "out-of-bounds access of an array or bytesN",
  "65": "out of memory",
  "81": "uninitialized function"
};
var BuiltinErrors = {
  "0x08c379a0": {
    signature: "Error(string)",
    name: "Error",
    inputs: ["string"],
    reason: (message) => {
      return `reverted with reason string ${JSON.stringify(message)}`;
    }
  },
  "0x4e487b71": {
    signature: "Panic(uint256)",
    name: "Panic",
    inputs: ["uint256"],
    reason: (code) => {
      let reason = "unknown panic code";
      if (code >= 0 && code <= 255 && PanicReasons2[code.toString()]) {
        reason = PanicReasons2[code.toString()];
      }
      return `reverted with panic code 0x${code.toString(16)} (${reason})`;
    }
  }
};
var Interface = class _Interface {
  /**
   *  All the Contract ABI members (i.e. methods, events, errors, etc).
   */
  fragments;
  /**
   *  The Contract constructor.
   */
  deploy;
  /**
   *  The Fallback method, if any.
   */
  fallback;
  /**
   *  If receiving ether is supported.
   */
  receive;
  #errors;
  #events;
  #functions;
  //    #structs: Map<string, StructFragment>;
  #abiCoder;
  /**
   *  Create a new Interface for the %%fragments%%.
   */
  constructor(fragments) {
    let abi = [];
    if (typeof fragments === "string") {
      abi = JSON.parse(fragments);
    } else {
      abi = fragments;
    }
    this.#functions = /* @__PURE__ */ new Map();
    this.#errors = /* @__PURE__ */ new Map();
    this.#events = /* @__PURE__ */ new Map();
    const frags = [];
    for (const a of abi) {
      try {
        frags.push(Fragment.from(a));
      } catch (error) {
        console.log(`[Warning] Invalid Fragment ${JSON.stringify(a)}:`, error.message);
      }
    }
    defineProperties(this, {
      fragments: Object.freeze(frags)
    });
    let fallback = null;
    let receive = false;
    this.#abiCoder = this.getAbiCoder();
    this.fragments.forEach((fragment, index) => {
      let bucket;
      switch (fragment.type) {
        case "constructor":
          if (this.deploy) {
            console.log("duplicate definition - constructor");
            return;
          }
          defineProperties(this, { deploy: fragment });
          return;
        case "fallback":
          if (fragment.inputs.length === 0) {
            receive = true;
          } else {
            assertArgument(!fallback || fragment.payable !== fallback.payable, "conflicting fallback fragments", `fragments[${index}]`, fragment);
            fallback = fragment;
            receive = fallback.payable;
          }
          return;
        case "function":
          bucket = this.#functions;
          break;
        case "event":
          bucket = this.#events;
          break;
        case "error":
          bucket = this.#errors;
          break;
        default:
          return;
      }
      const signature = fragment.format();
      if (bucket.has(signature)) {
        return;
      }
      bucket.set(signature, fragment);
    });
    if (!this.deploy) {
      defineProperties(this, {
        deploy: ConstructorFragment.from("constructor()")
      });
    }
    defineProperties(this, { fallback, receive });
  }
  /**
   *  Returns the entire Human-Readable ABI, as an array of
   *  signatures, optionally as %%minimal%% strings, which
   *  removes parameter names and unneceesary spaces.
   */
  format(minimal) {
    const format = minimal ? "minimal" : "full";
    const abi = this.fragments.map((f) => f.format(format));
    return abi;
  }
  /**
   *  Return the JSON-encoded ABI. This is the format Solidiy
   *  returns.
   */
  formatJson() {
    const abi = this.fragments.map((f) => f.format("json"));
    return JSON.stringify(abi.map((j) => JSON.parse(j)));
  }
  /**
   *  The ABI coder that will be used to encode and decode binary
   *  data.
   */
  getAbiCoder() {
    return AbiCoder.defaultAbiCoder();
  }
  // Find a function definition by any means necessary (unless it is ambiguous)
  #getFunction(key, values, forceUnique) {
    if (isHexString(key)) {
      const selector = key.toLowerCase();
      for (const fragment of this.#functions.values()) {
        if (selector === fragment.selector) {
          return fragment;
        }
      }
      return null;
    }
    if (key.indexOf("(") === -1) {
      const matching = [];
      for (const [name, fragment] of this.#functions) {
        if (name.split(
          "("
          /* fix:) */
        )[0] === key) {
          matching.push(fragment);
        }
      }
      if (values) {
        const lastValue = values.length > 0 ? values[values.length - 1] : null;
        let valueLength = values.length;
        let allowOptions = true;
        if (Typed.isTyped(lastValue) && lastValue.type === "overrides") {
          allowOptions = false;
          valueLength--;
        }
        for (let i = matching.length - 1; i >= 0; i--) {
          const inputs = matching[i].inputs.length;
          if (inputs !== valueLength && (!allowOptions || inputs !== valueLength - 1)) {
            matching.splice(i, 1);
          }
        }
        for (let i = matching.length - 1; i >= 0; i--) {
          const inputs = matching[i].inputs;
          for (let j = 0; j < values.length; j++) {
            if (!Typed.isTyped(values[j])) {
              continue;
            }
            if (j >= inputs.length) {
              if (values[j].type === "overrides") {
                continue;
              }
              matching.splice(i, 1);
              break;
            }
            if (values[j].type !== inputs[j].baseType) {
              matching.splice(i, 1);
              break;
            }
          }
        }
      }
      if (matching.length === 1 && values && values.length !== matching[0].inputs.length) {
        const lastArg = values[values.length - 1];
        if (lastArg == null || Array.isArray(lastArg) || typeof lastArg !== "object") {
          matching.splice(0, 1);
        }
      }
      if (matching.length === 0) {
        return null;
      }
      if (matching.length > 1 && forceUnique) {
        const matchStr = matching.map((m) => JSON.stringify(m.format())).join(", ");
        assertArgument(false, `ambiguous function description (i.e. matches ${matchStr})`, "key", key);
      }
      return matching[0];
    }
    const result = this.#functions.get(FunctionFragment.from(key).format());
    if (result) {
      return result;
    }
    return null;
  }
  /**
   *  Get the function name for %%key%%, which may be a function selector,
   *  function name or function signature that belongs to the ABI.
   */
  getFunctionName(key) {
    const fragment = this.#getFunction(key, null, false);
    assertArgument(fragment, "no matching function", "key", key);
    return fragment.name;
  }
  /**
   *  Returns true if %%key%% (a function selector, function name or
   *  function signature) is present in the ABI.
   *
   *  In the case of a function name, the name may be ambiguous, so
   *  accessing the [[FunctionFragment]] may require refinement.
   */
  hasFunction(key) {
    return !!this.#getFunction(key, null, false);
  }
  /**
   *  Get the [[FunctionFragment]] for %%key%%, which may be a function
   *  selector, function name or function signature that belongs to the ABI.
   *
   *  If %%values%% is provided, it will use the Typed API to handle
   *  ambiguous cases where multiple functions match by name.
   *
   *  If the %%key%% and %%values%% do not refine to a single function in
   *  the ABI, this will throw.
   */
  getFunction(key, values) {
    return this.#getFunction(key, values || null, true);
  }
  /**
   *  Iterate over all functions, calling %%callback%%, sorted by their name.
   */
  forEachFunction(callback) {
    const names2 = Array.from(this.#functions.keys());
    names2.sort((a, b2) => a.localeCompare(b2));
    for (let i = 0; i < names2.length; i++) {
      const name = names2[i];
      callback(this.#functions.get(name), i);
    }
  }
  // Find an event definition by any means necessary (unless it is ambiguous)
  #getEvent(key, values, forceUnique) {
    if (isHexString(key)) {
      const eventTopic = key.toLowerCase();
      for (const fragment of this.#events.values()) {
        if (eventTopic === fragment.topicHash) {
          return fragment;
        }
      }
      return null;
    }
    if (key.indexOf("(") === -1) {
      const matching = [];
      for (const [name, fragment] of this.#events) {
        if (name.split(
          "("
          /* fix:) */
        )[0] === key) {
          matching.push(fragment);
        }
      }
      if (values) {
        for (let i = matching.length - 1; i >= 0; i--) {
          if (matching[i].inputs.length < values.length) {
            matching.splice(i, 1);
          }
        }
        for (let i = matching.length - 1; i >= 0; i--) {
          const inputs = matching[i].inputs;
          for (let j = 0; j < values.length; j++) {
            if (!Typed.isTyped(values[j])) {
              continue;
            }
            if (values[j].type !== inputs[j].baseType) {
              matching.splice(i, 1);
              break;
            }
          }
        }
      }
      if (matching.length === 0) {
        return null;
      }
      if (matching.length > 1 && forceUnique) {
        const matchStr = matching.map((m) => JSON.stringify(m.format())).join(", ");
        assertArgument(false, `ambiguous event description (i.e. matches ${matchStr})`, "key", key);
      }
      return matching[0];
    }
    const result = this.#events.get(EventFragment.from(key).format());
    if (result) {
      return result;
    }
    return null;
  }
  /**
   *  Get the event name for %%key%%, which may be a topic hash,
   *  event name or event signature that belongs to the ABI.
   */
  getEventName(key) {
    const fragment = this.#getEvent(key, null, false);
    assertArgument(fragment, "no matching event", "key", key);
    return fragment.name;
  }
  /**
   *  Returns true if %%key%% (an event topic hash, event name or
   *  event signature) is present in the ABI.
   *
   *  In the case of an event name, the name may be ambiguous, so
   *  accessing the [[EventFragment]] may require refinement.
   */
  hasEvent(key) {
    return !!this.#getEvent(key, null, false);
  }
  /**
   *  Get the [[EventFragment]] for %%key%%, which may be a topic hash,
   *  event name or event signature that belongs to the ABI.
   *
   *  If %%values%% is provided, it will use the Typed API to handle
   *  ambiguous cases where multiple events match by name.
   *
   *  If the %%key%% and %%values%% do not refine to a single event in
   *  the ABI, this will throw.
   */
  getEvent(key, values) {
    return this.#getEvent(key, values || null, true);
  }
  /**
   *  Iterate over all events, calling %%callback%%, sorted by their name.
   */
  forEachEvent(callback) {
    const names2 = Array.from(this.#events.keys());
    names2.sort((a, b2) => a.localeCompare(b2));
    for (let i = 0; i < names2.length; i++) {
      const name = names2[i];
      callback(this.#events.get(name), i);
    }
  }
  /**
   *  Get the [[ErrorFragment]] for %%key%%, which may be an error
   *  selector, error name or error signature that belongs to the ABI.
   *
   *  If %%values%% is provided, it will use the Typed API to handle
   *  ambiguous cases where multiple errors match by name.
   *
   *  If the %%key%% and %%values%% do not refine to a single error in
   *  the ABI, this will throw.
   */
  getError(key, values) {
    if (isHexString(key)) {
      const selector = key.toLowerCase();
      if (BuiltinErrors[selector]) {
        return ErrorFragment.from(BuiltinErrors[selector].signature);
      }
      for (const fragment of this.#errors.values()) {
        if (selector === fragment.selector) {
          return fragment;
        }
      }
      return null;
    }
    if (key.indexOf("(") === -1) {
      const matching = [];
      for (const [name, fragment] of this.#errors) {
        if (name.split(
          "("
          /* fix:) */
        )[0] === key) {
          matching.push(fragment);
        }
      }
      if (matching.length === 0) {
        if (key === "Error") {
          return ErrorFragment.from("error Error(string)");
        }
        if (key === "Panic") {
          return ErrorFragment.from("error Panic(uint256)");
        }
        return null;
      } else if (matching.length > 1) {
        const matchStr = matching.map((m) => JSON.stringify(m.format())).join(", ");
        assertArgument(false, `ambiguous error description (i.e. ${matchStr})`, "name", key);
      }
      return matching[0];
    }
    key = ErrorFragment.from(key).format();
    if (key === "Error(string)") {
      return ErrorFragment.from("error Error(string)");
    }
    if (key === "Panic(uint256)") {
      return ErrorFragment.from("error Panic(uint256)");
    }
    const result = this.#errors.get(key);
    if (result) {
      return result;
    }
    return null;
  }
  /**
   *  Iterate over all errors, calling %%callback%%, sorted by their name.
   */
  forEachError(callback) {
    const names2 = Array.from(this.#errors.keys());
    names2.sort((a, b2) => a.localeCompare(b2));
    for (let i = 0; i < names2.length; i++) {
      const name = names2[i];
      callback(this.#errors.get(name), i);
    }
  }
  // Get the 4-byte selector used by Solidity to identify a function
  /*
  getSelector(fragment: ErrorFragment | FunctionFragment): string {
      if (typeof(fragment) === "string") {
          const matches: Array<Fragment> = [ ];
  
          try { matches.push(this.getFunction(fragment)); } catch (error) { }
          try { matches.push(this.getError(<string>fragment)); } catch (_) { }
  
          if (matches.length === 0) {
              logger.throwArgumentError("unknown fragment", "key", fragment);
          } else if (matches.length > 1) {
              logger.throwArgumentError("ambiguous fragment matches function and error", "key", fragment);
          }
  
          fragment = matches[0];
      }
  
      return dataSlice(id(fragment.format()), 0, 4);
  }
      */
  // Get the 32-byte topic hash used by Solidity to identify an event
  /*
  getEventTopic(fragment: EventFragment): string {
      //if (typeof(fragment) === "string") { fragment = this.getEvent(eventFragment); }
      return id(fragment.format());
  }
  */
  _decodeParams(params, data) {
    return this.#abiCoder.decode(params, data);
  }
  _encodeParams(params, values) {
    return this.#abiCoder.encode(params, values);
  }
  /**
   *  Encodes a ``tx.data`` object for deploying the Contract with
   *  the %%values%% as the constructor arguments.
   */
  encodeDeploy(values) {
    return this._encodeParams(this.deploy.inputs, values || []);
  }
  /**
   *  Decodes the result %%data%% (e.g. from an ``eth_call``) for the
   *  specified error (see [[getError]] for valid values for
   *  %%key%%).
   *
   *  Most developers should prefer the [[parseCallResult]] method instead,
   *  which will automatically detect a ``CALL_EXCEPTION`` and throw the
   *  corresponding error.
   */
  decodeErrorResult(fragment, data) {
    if (typeof fragment === "string") {
      const f = this.getError(fragment);
      assertArgument(f, "unknown error", "fragment", fragment);
      fragment = f;
    }
    assertArgument(dataSlice(data, 0, 4) === fragment.selector, `data signature does not match error ${fragment.name}.`, "data", data);
    return this._decodeParams(fragment.inputs, dataSlice(data, 4));
  }
  /**
   *  Encodes the transaction revert data for a call result that
   *  reverted from the the Contract with the sepcified %%error%%
   *  (see [[getError]] for valid values for %%fragment%%) with the %%values%%.
   *
   *  This is generally not used by most developers, unless trying to mock
   *  a result from a Contract.
   */
  encodeErrorResult(fragment, values) {
    if (typeof fragment === "string") {
      const f = this.getError(fragment);
      assertArgument(f, "unknown error", "fragment", fragment);
      fragment = f;
    }
    return concat([
      fragment.selector,
      this._encodeParams(fragment.inputs, values || [])
    ]);
  }
  /**
   *  Decodes the %%data%% from a transaction ``tx.data`` for
   *  the function specified (see [[getFunction]] for valid values
   *  for %%fragment%%).
   *
   *  Most developers should prefer the [[parseTransaction]] method
   *  instead, which will automatically detect the fragment.
   */
  decodeFunctionData(fragment, data) {
    if (typeof fragment === "string") {
      const f = this.getFunction(fragment);
      assertArgument(f, "unknown function", "fragment", fragment);
      fragment = f;
    }
    assertArgument(dataSlice(data, 0, 4) === fragment.selector, `data signature does not match function ${fragment.name}.`, "data", data);
    return this._decodeParams(fragment.inputs, dataSlice(data, 4));
  }
  /**
   *  Encodes the ``tx.data`` for a transaction that calls the function
   *  specified (see [[getFunction]] for valid values for %%fragment%%) with
   *  the %%values%%.
   */
  encodeFunctionData(fragment, values) {
    if (typeof fragment === "string") {
      const f = this.getFunction(fragment);
      assertArgument(f, "unknown function", "fragment", fragment);
      fragment = f;
    }
    return concat([
      fragment.selector,
      this._encodeParams(fragment.inputs, values || [])
    ]);
  }
  /**
   *  Decodes the result %%data%% (e.g. from an ``eth_call``) for the
   *  specified function (see [[getFunction]] for valid values for
   *  %%key%%).
   *
   *  Most developers should prefer the [[parseCallResult]] method instead,
   *  which will automatically detect a ``CALL_EXCEPTION`` and throw the
   *  corresponding error.
   */
  decodeFunctionResult(fragment, data) {
    if (typeof fragment === "string") {
      const f = this.getFunction(fragment);
      assertArgument(f, "unknown function", "fragment", fragment);
      fragment = f;
    }
    let message = "invalid length for result data";
    const bytes2 = getBytesCopy(data);
    if (bytes2.length % 32 === 0) {
      try {
        return this.#abiCoder.decode(fragment.outputs, bytes2);
      } catch (error) {
        message = "could not decode result data";
      }
    }
    assert(false, message, "BAD_DATA", {
      value: hexlify(bytes2),
      info: { method: fragment.name, signature: fragment.format() }
    });
  }
  makeError(_data, tx) {
    const data = getBytes(_data, "data");
    const error = AbiCoder.getBuiltinCallException("call", tx, data);
    const customPrefix = "execution reverted (unknown custom error)";
    if (error.message.startsWith(customPrefix)) {
      const selector = hexlify(data.slice(0, 4));
      const ef = this.getError(selector);
      if (ef) {
        try {
          const args = this.#abiCoder.decode(ef.inputs, data.slice(4));
          error.revert = {
            name: ef.name,
            signature: ef.format(),
            args
          };
          error.reason = error.revert.signature;
          error.message = `execution reverted: ${error.reason}`;
        } catch (e) {
          error.message = `execution reverted (coult not decode custom error)`;
        }
      }
    }
    const parsed = this.parseTransaction(tx);
    if (parsed) {
      error.invocation = {
        method: parsed.name,
        signature: parsed.signature,
        args: parsed.args
      };
    }
    return error;
  }
  /**
   *  Encodes the result data (e.g. from an ``eth_call``) for the
   *  specified function (see [[getFunction]] for valid values
   *  for %%fragment%%) with %%values%%.
   *
   *  This is generally not used by most developers, unless trying to mock
   *  a result from a Contract.
   */
  encodeFunctionResult(fragment, values) {
    if (typeof fragment === "string") {
      const f = this.getFunction(fragment);
      assertArgument(f, "unknown function", "fragment", fragment);
      fragment = f;
    }
    return hexlify(this.#abiCoder.encode(fragment.outputs, values || []));
  }
  /*
      spelunk(inputs: Array<ParamType>, values: ReadonlyArray<any>, processfunc: (type: string, value: any) => Promise<any>): Promise<Array<any>> {
          const promises: Array<Promise<>> = [ ];
          const process = function(type: ParamType, value: any): any {
              if (type.baseType === "array") {
                  return descend(type.child
              }
              if (type. === "address") {
              }
          };
  
          const descend = function (inputs: Array<ParamType>, values: ReadonlyArray<any>) {
              if (inputs.length !== values.length) { throw new Error("length mismatch"); }
              
          };
  
          const result: Array<any> = [ ];
          values.forEach((value, index) => {
              if (value == null) {
                  topics.push(null);
              } else if (param.baseType === "array" || param.baseType === "tuple") {
                  logger.throwArgumentError("filtering with tuples or arrays not supported", ("contract." + param.name), value);
              } else if (Array.isArray(value)) {
                  topics.push(value.map((value) => encodeTopic(param, value)));
              } else {
                  topics.push(encodeTopic(param, value));
              }
          });
      }
  */
  // Create the filter for the event with search criteria (e.g. for eth_filterLog)
  encodeFilterTopics(fragment, values) {
    if (typeof fragment === "string") {
      const f = this.getEvent(fragment);
      assertArgument(f, "unknown event", "eventFragment", fragment);
      fragment = f;
    }
    assert(values.length <= fragment.inputs.length, `too many arguments for ${fragment.format()}`, "UNEXPECTED_ARGUMENT", { count: values.length, expectedCount: fragment.inputs.length });
    const topics = [];
    if (!fragment.anonymous) {
      topics.push(fragment.topicHash);
    }
    const encodeTopic = (param, value) => {
      if (param.type === "string") {
        return id(value);
      } else if (param.type === "bytes") {
        return keccak256(hexlify(value));
      }
      if (param.type === "bool" && typeof value === "boolean") {
        value = value ? "0x01" : "0x00";
      } else if (param.type.match(/^u?int/)) {
        value = toBeHex(value);
      } else if (param.type.match(/^bytes/)) {
        value = zeroPadBytes(value, 32);
      } else if (param.type === "address") {
        this.#abiCoder.encode(["address"], [value]);
      }
      return zeroPadValue(hexlify(value), 32);
    };
    values.forEach((value, index) => {
      const param = fragment.inputs[index];
      if (!param.indexed) {
        assertArgument(value == null, "cannot filter non-indexed parameters; must be null", "contract." + param.name, value);
        return;
      }
      if (value == null) {
        topics.push(null);
      } else if (param.baseType === "array" || param.baseType === "tuple") {
        assertArgument(false, "filtering with tuples or arrays not supported", "contract." + param.name, value);
      } else if (Array.isArray(value)) {
        topics.push(value.map((value2) => encodeTopic(param, value2)));
      } else {
        topics.push(encodeTopic(param, value));
      }
    });
    while (topics.length && topics[topics.length - 1] === null) {
      topics.pop();
    }
    return topics;
  }
  encodeEventLog(fragment, values) {
    if (typeof fragment === "string") {
      const f = this.getEvent(fragment);
      assertArgument(f, "unknown event", "eventFragment", fragment);
      fragment = f;
    }
    const topics = [];
    const dataTypes = [];
    const dataValues = [];
    if (!fragment.anonymous) {
      topics.push(fragment.topicHash);
    }
    assertArgument(values.length === fragment.inputs.length, "event arguments/values mismatch", "values", values);
    fragment.inputs.forEach((param, index) => {
      const value = values[index];
      if (param.indexed) {
        if (param.type === "string") {
          topics.push(id(value));
        } else if (param.type === "bytes") {
          topics.push(keccak256(value));
        } else if (param.baseType === "tuple" || param.baseType === "array") {
          throw new Error("not implemented");
        } else {
          topics.push(this.#abiCoder.encode([param.type], [value]));
        }
      } else {
        dataTypes.push(param);
        dataValues.push(value);
      }
    });
    return {
      data: this.#abiCoder.encode(dataTypes, dataValues),
      topics
    };
  }
  // Decode a filter for the event and the search criteria
  decodeEventLog(fragment, data, topics) {
    if (typeof fragment === "string") {
      const f = this.getEvent(fragment);
      assertArgument(f, "unknown event", "eventFragment", fragment);
      fragment = f;
    }
    if (topics != null && !fragment.anonymous) {
      const eventTopic = fragment.topicHash;
      assertArgument(isHexString(topics[0], 32) && topics[0].toLowerCase() === eventTopic, "fragment/topic mismatch", "topics[0]", topics[0]);
      topics = topics.slice(1);
    }
    const indexed = [];
    const nonIndexed = [];
    const dynamic = [];
    fragment.inputs.forEach((param, index) => {
      if (param.indexed) {
        if (param.type === "string" || param.type === "bytes" || param.baseType === "tuple" || param.baseType === "array") {
          indexed.push(ParamType.from({ type: "bytes32", name: param.name }));
          dynamic.push(true);
        } else {
          indexed.push(param);
          dynamic.push(false);
        }
      } else {
        nonIndexed.push(param);
        dynamic.push(false);
      }
    });
    const resultIndexed = topics != null ? this.#abiCoder.decode(indexed, concat(topics)) : null;
    const resultNonIndexed = this.#abiCoder.decode(nonIndexed, data, true);
    const values = [];
    const keys = [];
    let nonIndexedIndex = 0, indexedIndex = 0;
    fragment.inputs.forEach((param, index) => {
      let value = null;
      if (param.indexed) {
        if (resultIndexed == null) {
          value = new Indexed(null);
        } else if (dynamic[index]) {
          value = new Indexed(resultIndexed[indexedIndex++]);
        } else {
          try {
            value = resultIndexed[indexedIndex++];
          } catch (error) {
            value = error;
          }
        }
      } else {
        try {
          value = resultNonIndexed[nonIndexedIndex++];
        } catch (error) {
          value = error;
        }
      }
      values.push(value);
      keys.push(param.name || null);
    });
    return Result.fromItems(values, keys);
  }
  /**
   *  Parses a transaction, finding the matching function and extracts
   *  the parameter values along with other useful function details.
   *
   *  If the matching function cannot be found, return null.
   */
  parseTransaction(tx) {
    const data = getBytes(tx.data, "tx.data");
    const value = getBigInt(tx.value != null ? tx.value : 0, "tx.value");
    const fragment = this.getFunction(hexlify(data.slice(0, 4)));
    if (!fragment) {
      return null;
    }
    const args = this.#abiCoder.decode(fragment.inputs, data.slice(4));
    return new TransactionDescription(fragment, fragment.selector, args, value);
  }
  parseCallResult(data) {
    throw new Error("@TODO");
  }
  /**
   *  Parses a receipt log, finding the matching event and extracts
   *  the parameter values along with other useful event details.
   *
   *  If the matching event cannot be found, returns null.
   */
  parseLog(log) {
    const fragment = this.getEvent(log.topics[0]);
    if (!fragment || fragment.anonymous) {
      return null;
    }
    return new LogDescription(fragment, fragment.topicHash, this.decodeEventLog(fragment, log.data, log.topics));
  }
  /**
   *  Parses a revert data, finding the matching error and extracts
   *  the parameter values along with other useful error details.
   *
   *  If the matching error cannot be found, returns null.
   */
  parseError(data) {
    const hexData = hexlify(data);
    const fragment = this.getError(dataSlice(hexData, 0, 4));
    if (!fragment) {
      return null;
    }
    const args = this.#abiCoder.decode(fragment.inputs, dataSlice(hexData, 4));
    return new ErrorDescription(fragment, fragment.selector, args);
  }
  /**
   *  Creates a new [[Interface]] from the ABI %%value%%.
   *
   *  The %%value%% may be provided as an existing [[Interface]] object,
   *  a JSON-encoded ABI or any Human-Readable ABI format.
   */
  static from(value) {
    if (value instanceof _Interface) {
      return value;
    }
    if (typeof value === "string") {
      return new _Interface(JSON.parse(value));
    }
    if (typeof value.formatJson === "function") {
      return new _Interface(value.formatJson());
    }
    if (typeof value.format === "function") {
      return new _Interface(value.format("json"));
    }
    return new _Interface(value);
  }
};

// ../engine/public-rpc.ts
function normalizePublicRpcEndpoint(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("DEPLOYMENT_RPC_URL_INVALID");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("DEPLOYMENT_RPC_URL_NOT_PUBLIC");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || isPrivateIpv4(hostname) || hostname === "::1" || hostname.startsWith("fc") || hostname.startsWith("fd") || hostname.startsWith("fe80:")) throw new Error("DEPLOYMENT_RPC_URL_NOT_PUBLIC");
  return url.toString();
}
function assertDistinctPublicRpcEndpoints(values) {
  const endpoints = values.map(normalizePublicRpcEndpoint);
  if (endpoints.length < 2 || endpoints.length > 4) throw new Error("DEPLOYMENT_RPC_QUORUM_INVALID");
  const hosts = endpoints.map((endpoint) => new URL(endpoint).hostname.toLowerCase());
  if (new Set(endpoints).size !== endpoints.length || new Set(hosts).size !== hosts.length) throw new Error("DEPLOYMENT_RPC_ENDPOINTS_NOT_INDEPENDENT");
  return endpoints;
}
function isPrivateIpv4(hostname) {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b2] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || a === 169 && b2 === 254 || a === 172 && b2 >= 16 && b2 <= 31 || a === 192 && b2 === 168;
}

// ../engine/price-history.ts
var SWAP_TOPIC = id("Swap(address,address,uint256,uint256,address)");
var BASE_BLOCK_SECONDS = 2;
var SPANS = [1e4, 2e3, 200, 100];
var MAX_REQUESTS_PER_HOST = 30;
var MAX_WINDOW = 6e4;
var CONFIRMATIONS = 2;
var MAX_RESPONSE_BYTES = 2e6;
var word = (data, index) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
var units = (value) => Number(value) / 1e18;
var topicAddress = (topic) => ("0x" + topic.slice(-40)).toLowerCase();
function tradeFromLog(log, ambr, jade, headBlock, headTime) {
  if (log.removed || log.topics[0]?.toLowerCase() !== SWAP_TOPIC || log.topics.length !== 4 || !/^0x[0-9a-f]{128}$/i.test(log.data)) return null;
  const tokenIn = topicAddress(log.topics[2]);
  const amountIn = word(log.data, 0), amountOut = word(log.data, 1);
  if (amountIn === 0n || amountOut === 0n) return null;
  const block = Number(BigInt(log.blockNumber));
  const base = { block, logIndex: Number(BigInt(log.logIndex)), tx: log.transactionHash.toLowerCase(), time: headTime - (headBlock - block) * BASE_BLOCK_SECONDS };
  if (tokenIn === ambr.toLowerCase()) return { ...base, price: units(amountOut) / units(amountIn), volumeAmbr: units(amountIn), side: "sell" };
  if (tokenIn === jade.toLowerCase()) return { ...base, price: units(amountIn) / units(amountOut), volumeAmbr: units(amountOut), side: "buy" };
  return null;
}
var logKey = (log) => `${BigInt(log.blockNumber)}:${BigInt(log.logIndex)}:${log.transactionHash.toLowerCase()}:${log.topics.join(",").toLowerCase()}:${log.data.toLowerCase()}`;
function agreedLogs(sets) {
  const keys = sets.map((set) => set.map(logKey).sort().join("|"));
  if (keys.some((key) => key !== keys[0])) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  return [...sets[0]].sort((a, b2) => Number(BigInt(a.blockNumber) - BigInt(b2.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b2.logIndex)));
}
function toCandles(trades, intervalSeconds) {
  return toCandlesBy(trades, intervalSeconds, (trade) => trade.volumeAmbr);
}
function toCandlesBy(trades, intervalSeconds, volumeOf) {
  const candles = [];
  for (const trade of trades) {
    const volume = volumeOf(trade);
    const time = Math.floor(trade.time / intervalSeconds) * intervalSeconds;
    const last = candles[candles.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, trade.price);
      last.low = Math.min(last.low, trade.price);
      last.close = trade.price;
      last.volume += volume;
    } else candles.push({ time, open: last ? last.close : trade.price, high: Math.max(trade.price, last?.close ?? trade.price), low: Math.min(trade.price, last?.close ?? trade.price), close: trade.price, volume });
  }
  return candles;
}
var emptyList = (value) => value.length >= 130 && /^0*$/.test(value.slice(66, 130));
var STABLE_SELECTORS = new Map([
  ...["0x0dfe1681", "0xd21220a7", "0xddca3f43", "0xc45a0155", "0x313ce567", "0x1698ee82", "0xe6a43905", "0x05e8746d", "0xda10610c", "0x17f11ecc", "0x88cc58e4", "0x6801cc30"].map((sel) => [sel, { ttl: 36e5 }]),
  ["0x6622e0d7", { ttl: 6e5, keep: (value) => !emptyList(value) }]
]);
var RPC_STABLE_TTL_MS = 36e5;
var STABLE_MAX = 2e4;
var stableAnswers = /* @__PURE__ */ new WeakMap();
var stableStore = null;
var stored = null;
var saveTimer = null;
var STORE_MAX = 5e3;
function setStableReadStore(store) {
  stableStore = store;
  stored = null;
}
var storedAnswers = () => {
  if (stored) return stored;
  stored = /* @__PURE__ */ new Map();
  try {
    const rows = JSON.parse(stableStore?.load() ?? "[]");
    const now = Date.now();
    if (Array.isArray(rows)) for (const row of rows.slice(0, STORE_MAX)) {
      if (!Array.isArray(row) || row.length !== 3) continue;
      const [k, v, until] = row;
      if (typeof k === "string" && k.length < 600 && typeof v === "string" && /^0x[0-9a-f]{1,128}$/i.test(v) && !/^0x0*$/i.test(v) && typeof until === "number" && until > now && until <= now + RPC_STABLE_TTL_MS) stored.set(k, { value: v, until });
    }
  } catch {
  }
  return stored;
};
var keepStored = (key, value, until) => {
  const map = storedAnswers();
  if (map.size >= STORE_MAX) map.clear();
  map.set(key, { value, until });
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const now = Date.now();
    try {
      stableStore?.save(JSON.stringify([...map].filter(([, x]) => x.until > now).map(([k, x]) => [k, x.value, x.until])));
    } catch {
    }
  }, 1e3);
};
var stableKey = (endpoint, method, params) => {
  if (method === "eth_chainId") return endpoint + "|chainId";
  if (method !== "eth_call") return "";
  const call = params[0];
  const data = typeof call?.data === "string" ? call.data.toLowerCase() : "";
  return typeof call?.to === "string" && STABLE_SELECTORS.has(data.slice(0, 10)) ? endpoint + "|" + call.to.toLowerCase() + "|" + data : "";
};
var stableRule = (params) => STABLE_SELECTORS.get(String(params[0]?.data ?? "").slice(0, 10).toLowerCase());
async function rpc(endpoint, method, params, fetchImpl = fetch, retries = 2, urgent = false) {
  const key = stableKey(endpoint, method, params);
  if (!key) return rpcFresh(endpoint, method, params, fetchImpl, retries, urgent);
  let kept = stableAnswers.get(fetchImpl);
  if (!kept) stableAnswers.set(fetchImpl, kept = /* @__PURE__ */ new Map());
  const hit = kept.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const usesStore = stableStore !== null && fetchImpl === globalThis.fetch;
  if (usesStore) {
    const saved = storedAnswers().get(key);
    if (saved && saved.until > Date.now()) {
      kept.set(key, saved);
      return saved.value;
    }
  }
  const value = await rpcFresh(endpoint, method, params, fetchImpl, retries, urgent);
  const rule = method === "eth_call" ? stableRule(params) : void 0;
  if (typeof value === "string" && !/^0x0*$/i.test(value) && (!rule?.keep || rule.keep(value))) {
    if (kept.size >= STABLE_MAX) kept.clear();
    const until = Date.now() + (rule?.ttl ?? RPC_STABLE_TTL_MS);
    kept.set(key, { value, until });
    if (usesStore && /^0x[0-9a-f]{1,128}$/i.test(value)) keepStored(key, value, until);
  }
  return value;
}
async function rpcFresh(endpoint, method, params, fetchImpl, retries, urgent = false) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rpcOnce(endpoint, method, params, fetchImpl, urgent);
    } catch (error) {
      if (error instanceof RevertedRpcError) throw error;
      const budget = error instanceof RateLimitedRpcError && retries > 0 ? retries + 1 : retries;
      if (!(error instanceof TransientRpcError) || attempt >= budget) throw new Error("V01_PRICE_RPC_FAILED");
      if (error instanceof RateLimitedRpcError && error.retryAfterMs > RPC_LONG_BAN_MS) throw new Error("V01_PRICE_RPC_FAILED");
      const waitMs = error instanceof RateLimitedRpcError ? Math.max(RPC_RATE_LIMIT_PAUSE_MS * (attempt + 1), error.retryAfterMs) : 500 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
var TransientRpcError = class extends Error {
};
var RateLimitedRpcError = class extends TransientRpcError {
  constructor(retryAfterMs = 0) {
    super("V01_PRICE_RPC_BUSY");
    this.retryAfterMs = retryAfterMs;
  }
  retryAfterMs;
};
var RPC_RATE_LIMIT_PAUSE_MS = 250;
var RPC_LONG_BAN_MS = 5e3;
var RPC_BAN_MAX_MS = 6e5;
var isRateLimit = (error) => {
  const e = error;
  return !!e && typeof e === "object" && (e.code === 1015 || e.code === 429 || /rate.?limit|too many requests|throttl|over rate|slow down/i.test(String(e.message ?? "")));
};
var RPC_HOST_SLOTS = 8;
var RPC_HOST_SLOTS_MIN = 4;
var RPC_HOST_SLOTS_MAX = 12;
var RPC_RECOVER_AFTER = 10;
var gates = /* @__PURE__ */ new Map();
var gateOf = (endpoint) => {
  let g = gates.get(endpoint);
  if (!g) gates.set(endpoint, g = { limit: RPC_HOST_SLOTS, active: 0, waiting: [], urgent: [], pausedUntil: 0, good: 0, refusals: 0, timer: null });
  return g;
};
var pump = (g) => {
  if (g.timer) return;
  while ((g.urgent.length || g.waiting.length) && g.active < g.limit) {
    const wait = g.pausedUntil - Date.now();
    if (wait > 0) {
      g.timer = setTimeout(() => {
        g.timer = null;
        pump(g);
      }, wait);
      return;
    }
    g.active++;
    (g.urgent.shift() ?? g.waiting.shift())();
  }
};
var takeSlot = (endpoint, urgent = false) => {
  const g = gateOf(endpoint);
  return new Promise((resolve) => {
    (urgent ? g.urgent : g.waiting).push(() => resolve(() => {
      g.active--;
      pump(g);
    }));
    pump(g);
  });
};
var urgentDepth = 0;
var urgentReadsActive = () => urgentDepth > 0;
function urgentReads(run) {
  urgentDepth++;
  try {
    return run();
  } finally {
    urgentDepth--;
  }
}
var noteHostRefusal = (endpoint, retryAfterMs) => {
  const g = gateOf(endpoint), now = Date.now();
  g.limit = Math.max(RPC_HOST_SLOTS_MIN, Math.floor(g.limit * 0.75));
  g.good = 0;
  const fresh = now >= g.pausedUntil;
  if (fresh) g.refusals++;
  const pause = retryAfterMs > RPC_LONG_BAN_MS ? 0 : Math.max(Math.min(RPC_RATE_LIMIT_PAUSE_MS * 2 ** (g.refusals - 1), 2e3), retryAfterMs);
  g.pausedUntil = Math.max(g.pausedUntil, now + pause);
};
var noteHostGood = (endpoint) => {
  hostStreak.delete(endpoint);
  const g = gateOf(endpoint);
  g.refusals = 0;
  if (++g.good >= RPC_RECOVER_AFTER && g.limit < RPC_HOST_SLOTS_MAX) {
    g.limit++;
    g.good = 0;
  }
};
var resetRpcPacing = () => {
  for (const g of gates.values()) if (g.timer) clearTimeout(g.timer);
  gates.clear();
  busyUntil.clear();
  hostStreak.clear();
  hostLatency.clear();
};
var rpcHostSlots = (endpoint) => gateOf(endpoint).limit;
var rpcLoad = (endpoint) => {
  const g = gates.get(endpoint);
  return g ? g.active + g.waiting.length + g.urgent.length : 0;
};
var hostLatency = /* @__PURE__ */ new Map();
var noteRpcLatency = (endpoint, ms) => {
  const prior = hostLatency.get(endpoint);
  hostLatency.set(endpoint, prior === void 0 ? ms : prior * 0.7 + ms * 0.3);
};
var rpcHostLatency = (endpoint) => hostLatency.get(endpoint);
var rpcExpectedWait = (endpoint, slowest) => (rpcLoad(endpoint) + 1) * (hostLatency.get(endpoint) ?? slowest);
var hostStreak = /* @__PURE__ */ new Map();
var rpcHostStreak = (endpoint) => hostStreak.get(endpoint) ?? 0;
var RevertedRpcError = class extends Error {
  constructor() {
    super("V01_PRICE_RPC_REVERTED");
  }
};
var isRevert = (error) => {
  const e = error;
  return !!e && typeof e === "object" && (e.code === 3 || /revert/i.test(String(e.message ?? "")));
};
var isRpcReadFailure = (error) => error instanceof Error && (error.message === "V01_PRICE_RPC_FAILED" || error.message === "V01_PRICE_RPC_DIVERGENCE");
var RPC_BUSY_COOLDOWN_MS = 6e4;
var busyUntil = /* @__PURE__ */ new Map();
var noteRpcBusy = (endpoint, now = Date.now(), cooldownMs = RPC_BUSY_COOLDOWN_MS) => {
  busyUntil.set(endpoint, Math.max(busyUntil.get(endpoint) ?? 0, now + cooldownMs));
};
var RPC_QUOTA_COOLDOWN_MS = 3e5;
var isQuota = (error) => {
  const e = error;
  return !!e && typeof e === "object" && /usage limit|reached the .{0,20}limit|quota|upgrade (here|your|to)|plan limit|payment required|exceeded your/i.test(String(e.message ?? ""));
};
var rpcBusy = (endpoint, now = Date.now()) => (busyUntil.get(endpoint) ?? 0) > now;
var MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
var MULTICALL_WINDOW_MS = 4;
var MULTICALL_MAX_ITEMS = 24;
var MULTICALL_MAX_CHARS = 4e4;
var pendingCalls = /* @__PURE__ */ new Map();
var noMulticall = /* @__PURE__ */ new Set();
var batching = true;
var setRpcCallGrouping = (on) => {
  batching = on;
};
var pad32 = (n2) => n2.toString(16).padStart(64, "0");
var hexOk = (v) => /^0x(?:[0-9a-f]{2})*$/i.test(v);
function encodeAggregate3(items) {
  const tuples = items.map((i) => {
    const d = i.data.slice(2), padded = d.padEnd(Math.ceil(d.length / 64) * 64, "0");
    return pad32(BigInt(i.to)) + pad32(1) + pad32(96) + pad32(d.length / 2) + padded;
  });
  let at = items.length * 32;
  const offs = [];
  for (const t of tuples) {
    offs.push(pad32(at));
    at += t.length / 2;
  }
  return "0x82ad56cb" + pad32(32) + pad32(items.length) + offs.join("") + tuples.join("");
}
function decodeAggregate3(result, count) {
  if (!hexOk(result)) return null;
  const hexStr = result.slice(2), at = (byte) => byte >= 0 && byte * 2 + 64 <= hexStr.length ? BigInt("0x" + hexStr.slice(byte * 2, byte * 2 + 64)) : null;
  const arr = at(0);
  if (arr === null || arr > 1n << 20n) return null;
  const base = Number(arr), n2 = at(base);
  if (n2 === null || Number(n2) !== count) return null;
  const out = [];
  for (let i = 0; i < count; i++) {
    const rel = at(base + 32 + i * 32);
    if (rel === null || rel > 1n << 20n) return null;
    const tuple = base + 32 + Number(rel), ok = at(tuple), off = at(tuple + 32);
    if (ok === null || off === null || off > 1n << 20n) return null;
    const lenAt = tuple + Number(off), len = at(lenAt);
    if (len === null || len > 1n << 20n) return null;
    const start = (lenAt + 32) * 2, end = start + Number(len) * 2;
    if (end > hexStr.length) return null;
    out.push({ ok: ok === 1n, data: "0x" + hexStr.slice(start, end) });
  }
  return out;
}
function groupedCall(endpoint, to, data, block, urgent) {
  return new Promise((resolve, reject) => {
    const key = endpoint + "|" + block;
    let g = pendingCalls.get(key);
    if (!g) pendingCalls.set(key, g = { endpoint, block, items: [], chars: 0, timer: null });
    g.items.push({ to, data, urgent, resolve, reject });
    g.chars += data.length + 130;
    const flush = () => {
      if (g.timer) clearTimeout(g.timer);
      g.timer = null;
      if (pendingCalls.get(key) === g) pendingCalls.delete(key);
      void sendGroup(g.endpoint, g.block, g.items);
    };
    if (g.items.length >= MULTICALL_MAX_ITEMS || g.chars >= MULTICALL_MAX_CHARS) flush();
    else if (!g.timer) g.timer = setTimeout(flush, MULTICALL_WINDOW_MS);
  });
}
async function sendGroup(endpoint, block, items) {
  const alone = (list) => {
    for (const it of list) rpcOnceDirect(endpoint, "eth_call", [{ to: it.to, data: it.data }, block], fetch, it.urgent).then(it.resolve, it.reject);
  };
  if (items.length === 1 || noMulticall.has(endpoint)) return alone(items);
  try {
    const raw = await rpcOnceDirect(endpoint, "eth_call", [{ to: MULTICALL3, data: encodeAggregate3(items) }, block], fetch, items.some((i) => i.urgent));
    const decoded = typeof raw === "string" ? decodeAggregate3(raw, items.length) : null;
    if (!decoded) {
      if (typeof raw === "string" && /^0x0*$/.test(raw)) noMulticall.add(endpoint);
      return alone(items);
    }
    items.forEach((it, i) => {
      if (decoded[i].ok) it.resolve(decoded[i].data);
      else it.reject(new RevertedRpcError());
    });
  } catch (error) {
    if (error instanceof TransientRpcError) for (const it of items) it.reject(error);
    else alone(items);
  }
}
async function rpcOnce(endpoint, method, params, fetchImpl, urgent = false) {
  if (batching && method === "eth_call" && fetchImpl === globalThis.fetch) {
    const call = params[0], block = params[1];
    if (call && typeof call.to === "string" && typeof call.data === "string" && /^0x[0-9a-fA-F]{40}$/.test(call.to) && hexOk(call.data) && call.data.length >= 10 && Object.keys(call).every((k) => k === "to" || k === "data") && typeof block === "string" && /^0x[0-9a-f]+$/.test(block)) return groupedCall(endpoint, call.to, call.data, block, urgent);
  }
  return rpcOnceDirect(endpoint, method, params, fetchImpl, urgent);
}
async function rpcOnceDirect(endpoint, method, params, fetchImpl, urgent = false) {
  const release = await takeSlot(endpoint, urgent);
  const sentAt = Date.now();
  try {
    const value = await rpcOnceNow(endpoint, method, params, fetchImpl);
    noteRpcLatency(endpoint, Date.now() - sentAt);
    noteHostGood(endpoint);
    return value;
  } catch (error) {
    if (error instanceof RateLimitedRpcError) {
      hostStreak.set(endpoint, (hostStreak.get(endpoint) ?? 0) + 1);
      noteHostRefusal(endpoint, error.retryAfterMs);
    }
    throw error;
  } finally {
    release();
  }
}
async function rpcOnceNow(endpoint, method, params, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8e3);
  try {
    const response = await fetchImpl(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (response.status === 429 || response.status >= 500) {
      noteRpcBusy(endpoint);
      const seconds = Number(response.headers?.get?.("retry-after"));
      const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1e3, RPC_BAN_MAX_MS) : 0;
      if (retryAfterMs > RPC_LONG_BAN_MS) busyUntil.set(endpoint, Math.max(busyUntil.get(endpoint) ?? 0, Date.now() + retryAfterMs));
      if (response.status === 429) throw new RateLimitedRpcError(retryAfterMs);
      throw new TransientRpcError("V01_PRICE_RPC_BUSY");
    }
    const text = await response.text();
    if (response.status === 402) noteRpcBusy(endpoint, Date.now(), RPC_QUOTA_COOLDOWN_MS);
    else if (response.status === 400 || response.status === 401 || response.status === 403) noteRpcBusy(endpoint);
    if (!response.ok || text.length > MAX_RESPONSE_BYTES) throw new Error("V01_PRICE_RPC_FAILED");
    const body = JSON.parse(text);
    if (body.error !== void 0 && isRevert(body.error)) throw new RevertedRpcError();
    if (body.error !== void 0 && isQuota(body.error)) {
      noteRpcBusy(endpoint, Date.now(), RPC_QUOTA_COOLDOWN_MS);
      throw new Error("V01_PRICE_RPC_FAILED");
    }
    if (body.error !== void 0 && isRateLimit(body.error)) {
      noteRpcBusy(endpoint);
      throw new RateLimitedRpcError();
    }
    if (body.error !== void 0 || body.result === void 0) throw new Error("V01_PRICE_RPC_FAILED");
    return body.result;
  } catch (error) {
    if (error instanceof RevertedRpcError) throw error;
    if (error instanceof TransientRpcError) throw error;
    if (error?.name === "AbortError" || error instanceof TypeError) throw new TransientRpcError("V01_PRICE_RPC_BUSY");
    throw new Error("V01_PRICE_RPC_FAILED");
  } finally {
    clearTimeout(timer);
  }
}
var hex = (value) => "0x" + value.toString(16);
async function getLogs(endpoint, address12, topic, from, to, fetchImpl) {
  const result = await rpc(endpoint, "eth_getLogs", [{ address: address12, topics: [topic], fromBlock: hex(from), toBlock: hex(to) }], fetchImpl);
  if (!Array.isArray(result)) throw new Error("V01_PRICE_RPC_FAILED");
  return result;
}
async function probeSpan(endpoint, address12, topic, head, fetchImpl, spans = SPANS) {
  for (const span of spans) {
    try {
      await getLogs(endpoint, address12, topic, Math.max(0, head - span + 1), head, fetchImpl);
      return span;
    } catch {
    }
  }
  throw new Error("V01_PRICE_RPC_FAILED");
}
async function readLogs(endpoint, address12, topic, from, to, span, fetchImpl) {
  const ranges = [];
  for (let start = from; start <= to; start += span) ranges.push([start, Math.min(to, start + span - 1)]);
  const results = new Array(ranges.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, ranges.length) }, async () => {
    while (next < ranges.length) {
      const i = next++;
      results[i] = await withRetry(() => getLogs(endpoint, address12, topic, ranges[i][0], ranges[i][1], fetchImpl));
    }
  }));
  return results.flat();
}
async function withRetry(read) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}
function distinctEndpoints(values) {
  if (values.length < 2 || values.length > 12) throw new Error("DEPLOYMENT_RPC_QUORUM_INVALID");
  const endpoints = values.map(normalizePublicRpcEndpoint);
  const hosts = endpoints.map((e) => new URL(e).hostname.toLowerCase());
  if (new Set(endpoints).size !== endpoints.length || new Set(hosts).size !== hosts.length) throw new Error("DEPLOYMENT_RPC_ENDPOINTS_NOT_INDEPENDENT");
  return endpoints;
}
async function readAgreedLogs(input) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const listed = distinctEndpoints(input.endpoints);
  const heads = await Promise.allSettled(listed.map(async (endpoint) => Number(BigInt(await rpc(endpoint, "eth_blockNumber", [], fetchImpl)))));
  const alive = listed.filter((_, i) => heads[i].status === "fulfilled");
  const head = Math.min(...heads.flatMap((h) => h.status === "fulfilled" ? [h.value] : [])) - CONFIRMATIONS;
  if (alive.length < 2 || !(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
  const need = input.fromBlockMin === void 0 ? void 0 : head - input.fromBlockMin + 1;
  if (need !== void 0 && need <= 0) {
    const b2 = await rpc(alive[0], "eth_getBlockByNumber", [hex(head), false], fetchImpl);
    if (!b2?.timestamp) throw new Error("V01_PRICE_RPC_FAILED");
    return { endpoints: alive, logs: [], head, headTime: Number(BigInt(b2.timestamp)), fromBlock: head + 1 };
  }
  const probeSpans = need === void 0 || need >= SPANS[0] ? SPANS : [need, ...SPANS.filter((x) => x < need)];
  const probes = need !== void 0 && need <= SPANS[SPANS.length - 1] ? alive.map(() => ({ status: "fulfilled", value: need })) : await Promise.allSettled(alive.map((endpoint) => probeSpan(endpoint, input.address, input.topic, head, fetchImpl, probeSpans)));
  const working = alive.map((endpoint, i) => ({ endpoint, span: probes[i].status === "fulfilled" ? probes[i].value : 0 })).filter((w) => w.span > 0).sort((a, b2) => b2.span - a.span);
  if (working.length < 2) throw new Error("V01_PRICE_RPC_FAILED");
  let fromBlock = 0;
  let sets = [];
  let chosen = [];
  for (; ; ) {
    chosen = working.slice(0, 2);
    if (chosen.length < 2) throw new Error("V01_PRICE_RPC_FAILED");
    const full = Math.min(MAX_WINDOW, Math.min(chosen[0].span, chosen[1].span) * MAX_REQUESTS_PER_HOST, need ?? MAX_WINDOW);
    let failed = [];
    let found = false;
    for (const size of [full, Math.floor(full / 4), Math.floor(full / 16), Math.floor(full / 64)]) {
      if (size < 1) break;
      const from = Math.max(0, head - size + 1);
      if (size <= Math.min(chosen[0].span, chosen[1].span)) {
        fromBlock = from;
        found = true;
        failed = [];
        break;
      }
      const tests = await Promise.allSettled(chosen.map((c) => getLogs(c.endpoint, input.address, input.topic, from, Math.min(head, from + c.span - 1), fetchImpl)));
      failed = chosen.filter((_, i) => tests[i].status === "rejected");
      if (!failed.length) {
        fromBlock = from;
        found = true;
        break;
      }
    }
    if (!found) {
      if (!failed.length) throw new Error("V01_PRICE_RPC_FAILED");
      for (const f of failed) working.splice(working.indexOf(f), 1);
      continue;
    }
    const reads = await Promise.allSettled(chosen.map((c) => readLogs(c.endpoint, input.address, input.topic, fromBlock, head, c.span, fetchImpl)));
    if (reads.every((r) => r.status === "fulfilled")) {
      sets = reads.map((r) => r.value);
      break;
    }
    for (const [i, r] of reads.entries()) if (r.status === "rejected") working.splice(working.indexOf(chosen[i]), 1);
  }
  const endpoints = [...chosen.map((c) => c.endpoint), ...alive.filter((e) => !chosen.some((c) => c.endpoint === e))];
  const block = await rpc(endpoints[0], "eth_getBlockByNumber", [hex(head), false], fetchImpl);
  if (!block?.timestamp) throw new Error("V01_PRICE_RPC_FAILED");
  let fromTime;
  if (input.withFromTime && !(input.skipFromTimeAtMin && fromBlock === input.fromBlockMin)) {
    const [first] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
      const b2 = await rpc(endpoint, "eth_getBlockByNumber", [hex(fromBlock), false], fetchImpl, spareLeft ? 0 : 2);
      if (!b2 || typeof b2.timestamp !== "string" || !/^0x[0-9a-f]+$/i.test(b2.timestamp)) throw new Error("V01_PRICE_RPC_FAILED");
      return b2.timestamp.toLowerCase();
    }, (value) => value);
    fromTime = Number(BigInt(first));
  }
  return { endpoints, logs: agreedLogs(sets), head, headTime: Number(BigInt(block.timestamp)), fromBlock, ...fromTime === void 0 ? {} : { fromTime } };
}
async function agreedAnswers(endpoints, read, key) {
  const need = Math.min(2, endpoints.length);
  if (need === 0) throw new Error("V01_PRICE_RPC_FAILED");
  const now = Date.now();
  const known = endpoints.map((e) => hostLatency.get(e)).filter((x) => x !== void 0), slowest = known.length ? Math.max(1, Math.max(...known)) : 1;
  const order = [...endpoints.filter((e) => !rpcBusy(e, now)).map((e, i) => ({ e, i, load: rpcExpectedWait(e, slowest) })).sort((x, y) => x.load - y.load || x.i - y.i).map((x) => x.e), ...endpoints.filter((e) => rpcBusy(e, now)).map((e, i) => ({ e, i, streak: rpcHostStreak(e) })).sort((x, y) => x.streak - y.streak || x.i - y.i).map((x) => x.e)];
  const answers = [];
  const answered = /* @__PURE__ */ new Set();
  let reverts = 0;
  let next = 0;
  await Promise.all(Array.from({ length: need }, async () => {
    while (next < endpoints.length && answers.length + reverts < need) {
      const endpoint = order[next++];
      const spare = order.slice(next).some((e) => !rpcBusy(e, now));
      try {
        answers.push(await read(endpoint, spare));
        answered.add(endpoint);
        return;
      } catch (error) {
        if (error instanceof RevertedRpcError) {
          reverts++;
          answered.add(endpoint);
          return;
        }
      }
    }
  }));
  for (const endpoint of order) {
    if (answers.length + reverts >= need) break;
    if (answered.has(endpoint)) continue;
    try {
      answers.push(await read(endpoint, false));
      answered.add(endpoint);
    } catch (error) {
      if (error instanceof RevertedRpcError) {
        reverts++;
        answered.add(endpoint);
      }
    }
  }
  if (answers.length + reverts < need) throw new Error("V01_PRICE_RPC_FAILED");
  if (reverts && answers.length) {
    for (const endpoint of order) {
      if (answers.length >= 2) break;
      if (answered.has(endpoint)) continue;
      try {
        answers.push(await read(endpoint, false));
        answered.add(endpoint);
      } catch (error) {
        if (error instanceof RevertedRpcError) answered.add(endpoint);
      }
    }
    if (answers.length < 2 || answers.some((answer) => key(answer) !== key(answers[0]))) throw new Error("V01_PRICE_RPC_DIVERGENCE");
    return answers;
  }
  if (reverts) throw new RevertedRpcError();
  if (answers.some((answer) => key(answer) !== key(answers[0]))) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  return answers;
}
var AGREED_CALL_KEEP_MS = 2e4;
var AGREED_CALL_MAX = 4e3;
var agreedCalls = /* @__PURE__ */ new WeakMap();
function agreedCall(endpoints, to, data, block, fetchImpl = fetch) {
  const urgent = urgentReadsActive();
  let memo = agreedCalls.get(fetchImpl);
  if (!memo) agreedCalls.set(fetchImpl, memo = /* @__PURE__ */ new Map());
  const key = `${endpoints.join(",")}|${to.toLowerCase()}|${data.toLowerCase()}|${block}`;
  const hit = memo.get(key);
  if (hit && hit.until > Date.now()) return hit.answer;
  const answer = readAgreedCall(endpoints, to, data, block, fetchImpl, urgent);
  if (memo.size >= AGREED_CALL_MAX) {
    for (const [k, v] of memo) if (v.until <= Date.now()) memo.delete(k);
  }
  if (memo.size >= AGREED_CALL_MAX) memo.clear();
  const entry2 = { answer, until: Date.now() + AGREED_CALL_KEEP_MS };
  memo.set(key, entry2);
  answer.catch(() => {
    if (memo.get(key) === entry2) memo.delete(key);
  });
  return answer;
}
async function readAgreedCall(endpoints, to, data, block, fetchImpl, urgent = false) {
  const [answer] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_call", [{ to, data }, hex(block)], fetchImpl, spareLeft ? 0 : 2, urgent);
    if (typeof value !== "string" || !/^0x[0-9a-f]*$/i.test(value)) throw new Error("V01_PRICE_RPC_FAILED");
    return value.toLowerCase();
  }, (value) => value);
  return answer;
}
async function readV01Market(input) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const window = await readAgreedLogs({ endpoints: input.endpoints, address: input.pool, topic: SWAP_TOPIC, fetchImpl });
  const trades = window.logs.map((log) => tradeFromLog(log, input.ambr, input.jade, window.head, window.headTime)).filter((t) => t !== null);
  const reserves = await agreedCall(window.endpoints, input.pool, "0x0902f1ac", window.head, fetchImpl);
  return { trades, lastPrice: spotPrice(reserves, input.ambr, input.jade), head: window.head, fromBlock: window.fromBlock };
}
function spotPrice(data, ambr, jade) {
  if (!/^0x[0-9a-f]{128,}$/i.test(data)) return null;
  const r0 = word(data, 0), r1 = word(data, 1);
  if (r0 === 0n || r1 === 0n) return null;
  const ambrIsToken0 = BigInt(ambr) < BigInt(jade);
  const [rAmbr, rJade] = ambrIsToken0 ? [r0, r1] : [r1, r0];
  return units(rJade) / units(rAmbr);
}

// ../engine/uniswap-v2-market.ts
var V2_SWAP_TOPIC = id("Swap(address,uint256,uint256,uint256,uint256,address)");
var MARKET_LIST_SCHEMA = "realdex.market-list.v1";
var MARKET_LIST_SCHEMA_V2 = "realdex.market-list.v2";
var DEFAULT_FEE_BPS = 30;
var MAX_MARKETS = 60;
var ENTRY_KEYS = ["id", "label", "kind", "chainId", "blockSeconds", "rpcs", "factory", "pair", "base", "quote"];
function strict(value, keys, code) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
  const item = value;
  if (Object.keys(item).length !== keys.length || keys.some((key) => !(key in item))) throw new Error(code);
  return item;
}
var address = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("MARKET_LIST_ADDRESS_INVALID");
  }
};
function token(value) {
  const item = strict(value, ["symbol", "address", "decimals"], "MARKET_LIST_TOKEN_INVALID");
  if (typeof item.symbol !== "string" || !/^[A-Za-z0-9.]{1,12}$/.test(item.symbol) || !Number.isInteger(item.decimals) || item.decimals < 0 || item.decimals > 36) throw new Error("MARKET_LIST_TOKEN_INVALID");
  return { symbol: item.symbol, address: address(item.address), decimals: item.decimals };
}
function entry(value, v2) {
  if (!v2) return strict(value, ENTRY_KEYS, "MARKET_LIST_ENTRY_INVALID");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("MARKET_LIST_ENTRY_INVALID");
  const item = value;
  const keys = Object.keys(item);
  if (keys.some((key) => !ENTRY_KEYS.includes(key) && key !== "router" && key !== "feeBps" && key !== "middle") || ENTRY_KEYS.some((key) => !(key in item))) throw new Error("MARKET_LIST_ENTRY_INVALID");
  return item;
}
function parseMarketList(input) {
  const list = strict(input, ["schema", "markets"], "MARKET_LIST_INVALID");
  const v2 = list.schema === MARKET_LIST_SCHEMA_V2;
  if (list.schema !== MARKET_LIST_SCHEMA && !v2 || !Array.isArray(list.markets) || list.markets.length < 1 || list.markets.length > MAX_MARKETS) throw new Error("MARKET_LIST_INVALID");
  const markets = list.markets.map((value) => {
    const item = entry(value, v2);
    if (item.kind !== "uniswap-v2") throw new Error("MARKET_LIST_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("MARKET_LIST_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0 || typeof item.blockSeconds !== "number" || !(item.blockSeconds > 0 && item.blockSeconds <= 60)) throw new Error("MARKET_LIST_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("MARKET_LIST_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const base = token(item.base), quote = token(item.quote);
    if (base.address === quote.address) throw new Error("MARKET_LIST_ENTRY_INVALID");
    const router = "router" in item ? address(item.router) : null;
    const feeBps = "feeBps" in item ? item.feeBps : DEFAULT_FEE_BPS;
    if (!Number.isInteger(feeBps) || feeBps < 1 || feeBps > 100) throw new Error("MARKET_LIST_ENTRY_INVALID");
    if ("middle" in item && item.middle !== false) throw new Error("MARKET_LIST_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "uniswap-v2", chainId: item.chainId, blockSeconds: item.blockSeconds, rpcs, factory: address(item.factory), pair: address(item.pair), base, quote, router, feeBps, ..."middle" in item ? { middle: false } : {} };
  });
  if (new Set(markets.map((m) => m.id)).size !== markets.length) throw new Error("MARKET_LIST_ENTRY_INVALID");
  return markets;
}
var word2 = (data, index) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
var pad = (value) => value.slice(2).toLowerCase().padStart(64, "0");
var scaled = (value, decimals) => Number(value) / 10 ** decimals;
var wordAddress = (data) => {
  if (!/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("MARKET_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
function v2TradeFromLog(log, market, baseIsToken0, head, headTime) {
  if (log.removed || log.topics[0]?.toLowerCase() !== V2_SWAP_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-f]{256}$/i.test(log.data)) return null;
  const [in0, in1, out0, out1] = [0, 1, 2, 3].map((i) => word2(log.data, i));
  const [baseIn, quoteIn, baseOut, quoteOut] = baseIsToken0 ? [in0, in1, out0, out1] : [in1, in0, out1, out0];
  const b2 = market.base.decimals, q = market.quote.decimals;
  const block = Number(BigInt(log.blockNumber));
  const common = { block, logIndex: Number(BigInt(log.logIndex)), tx: log.transactionHash.toLowerCase(), time: headTime - (head - block) * market.blockSeconds };
  if (baseIn > 0n && quoteOut > 0n && baseOut === 0n && quoteIn === 0n) return { ...common, price: scaled(quoteOut, q) / scaled(baseIn, b2), volumeAmbr: scaled(baseIn, b2), side: "sell" };
  if (quoteIn > 0n && baseOut > 0n && baseIn === 0n && quoteOut === 0n) return { ...common, price: scaled(quoteIn, q) / scaled(baseOut, b2), volumeAmbr: scaled(baseOut, b2), side: "buy" };
  return null;
}
function v2SpotPrice(reserves, market, baseIsToken0) {
  if (!/^0x[0-9a-f]{192}$/i.test(reserves)) return null;
  const r0 = word2(reserves, 0), r1 = word2(reserves, 1);
  if (r0 === 0n || r1 === 0n) return null;
  const [rb, rq] = baseIsToken0 ? [r0, r1] : [r1, r0];
  return scaled(rq, market.quote.decimals) / scaled(rb, market.base.decimals);
}
async function readV2Market(market, fetchImpl = fetch) {
  const chainIds = await agreedAnswers(market.rpcs, (endpoint, spareLeft) => rpc(endpoint, "eth_chainId", [], fetchImpl, spareLeft ? 0 : 2), (value) => String(value)).catch((error) => {
    if (error.message === "V01_PRICE_RPC_DIVERGENCE") throw new Error("MARKET_CHAIN_MISMATCH");
    throw error;
  });
  if (chainIds.some((value) => typeof value !== "string" || BigInt(value) !== BigInt(market.chainId))) throw new Error("MARKET_CHAIN_MISMATCH");
  let window;
  try {
    window = await readAgreedLogs({ endpoints: market.rpcs, address: market.pair, topic: V2_SWAP_TOPIC, fetchImpl });
  } catch (error) {
    if (error.message === "V01_PRICE_RPC_DIVERGENCE") throw error;
    const heads = await agreedAnswers(market.rpcs, async (endpoint, spareLeft) => Number(BigInt(await rpc(endpoint, "eth_blockNumber", [], fetchImpl, spareLeft ? 0 : 2))), () => "");
    const head = Math.min(...heads) - 2;
    window = { endpoints: market.rpcs, logs: [], head, headTime: 0, fromBlock: head };
  }
  const call = (to, data) => agreedCall(window.endpoints, to, data, window.head, fetchImpl);
  const [listed, token0, token1, baseDecimals, quoteDecimals, reserves] = await Promise.all([
    call(market.factory, "0xe6a43905" + pad(market.base.address) + pad(market.quote.address)),
    call(market.pair, "0x0dfe1681"),
    call(market.pair, "0xd21220a7"),
    call(market.base.address, "0x313ce567"),
    call(market.quote.address, "0x313ce567"),
    call(market.pair, "0x0902f1ac")
  ]);
  if (wordAddress(listed) !== market.pair) throw new Error("MARKET_IDENTITY_MISMATCH");
  const t0 = wordAddress(token0), t1 = wordAddress(token1);
  const baseIsToken0 = t0 === market.base.address;
  if (!(baseIsToken0 ? t1 === market.quote.address : t0 === market.quote.address && t1 === market.base.address)) throw new Error("MARKET_IDENTITY_MISMATCH");
  if (!/^0x[0-9a-f]{64}$/.test(baseDecimals) || !/^0x[0-9a-f]{64}$/.test(quoteDecimals) || BigInt(baseDecimals) !== BigInt(market.base.decimals) || BigInt(quoteDecimals) !== BigInt(market.quote.decimals)) throw new Error("MARKET_DECIMALS_MISMATCH");
  const trades = window.logs.map((log) => v2TradeFromLog(log, market, baseIsToken0, window.head, window.headTime)).filter((t) => t !== null);
  return { trades, lastPrice: v2SpotPrice(reserves, market, baseIsToken0), head: window.head, fromBlock: window.fromBlock, historyUnavailable: window.headTime === 0 };
}

// ../engine/v2-route.ts
var V2_EXECUTION_CHAIN_IDS = Object.freeze([84532, 8453, 42161, 1, 137, 56, 43114, 10, 130, 480, 42220, 7777777, 324, 143, 59144, 57073, 100]);
var V2_DEADLINE_SECONDS = 300;
var V2_MAX_SLIPPAGE_BPS = 500;
var CONFIRMATIONS2 = 2;
var ZERO = "0x0000000000000000000000000000000000000000";
var ROUTER = new Interface(["function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)"]);
function liveV2Readers(fetchImpl = fetch) {
  return {
    chainId: async (rpcs) => {
      const urgent = urgentReadsActive();
      const [id2] = await agreedAnswers(rpcs, async (endpoint, spareLeft) => {
        const v = await rpc(endpoint, "eth_chainId", [], fetchImpl, spareLeft ? 0 : 2, urgent);
        if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("V01_PRICE_RPC_FAILED");
        return BigInt(v);
      }, (id3) => id3.toString());
      return Number(id2);
    },
    head: async (rpcs) => {
      const urgent = urgentReadsActive();
      const heads = await agreedAnswers(rpcs, async (endpoint, spareLeft) => {
        const v = await rpc(endpoint, "eth_blockNumber", [], fetchImpl, spareLeft ? 0 : 2, urgent);
        if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("V01_PRICE_RPC_FAILED");
        return Number(BigInt(v));
      }, () => "");
      const head = Math.min(...heads) - CONFIRMATIONS2;
      if (!(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
      return head;
    },
    call: (rpcs, to, data, block) => agreedCall(rpcs, to, data, block, fetchImpl)
  };
}
function v2AmountOut(amountIn, reserveIn, reserveOut, feeBps) {
  if (typeof amountIn !== "bigint" || typeof reserveIn !== "bigint" || typeof reserveOut !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  if (reserveIn <= 0n || reserveOut <= 0n) throw new Error("V2_INSUFFICIENT_LIQUIDITY");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 1e4) throw new Error("V2_FEE_INVALID");
  const withFee = amountIn * BigInt(1e4 - feeBps);
  return withFee * reserveOut / (reserveIn * 10000n + withFee);
}
var same = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var word3 = (data, index) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
var pad2 = (value) => value.slice(2).toLowerCase().padStart(64, "0");
var wordAddress2 = (data) => {
  if (!/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("V2_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var normalize = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("V2_ADDRESS_INVALID");
  }
};
function orient(market, tokenIn, tokenOut) {
  const a = normalize(tokenIn), base = market.base.address.toLowerCase(), quote = market.quote.address.toLowerCase();
  if (a === base && (tokenOut === void 0 || normalize(tokenOut) === quote)) return { tokenIn: base, tokenOut: quote, baseIsIn: true };
  if (a === quote && (tokenOut === void 0 || normalize(tokenOut) === base)) return { tokenIn: quote, tokenOut: base, baseIsIn: false };
  throw new Error("V2_TOKEN_MISMATCH");
}
async function readV2PairState(market, readers, block) {
  if (await readers.chainId(market.rpcs) !== market.chainId) throw new Error("V2_CHAIN_MISMATCH");
  const at = block ?? await readers.head(market.rpcs);
  const call = (to, data) => readers.call(market.rpcs, to, data, at);
  const [listed, token0, token1, reserves] = await Promise.all([
    call(market.factory, "0xe6a43905" + pad2(market.base.address) + pad2(market.quote.address)),
    call(market.pair, "0x0dfe1681"),
    call(market.pair, "0xd21220a7"),
    call(market.pair, "0x0902f1ac")
  ]);
  if (wordAddress2(listed) !== market.pair.toLowerCase()) throw new Error("V2_IDENTITY_MISMATCH");
  const t0 = wordAddress2(token0), t1 = wordAddress2(token1);
  const base = market.base.address.toLowerCase(), quote = market.quote.address.toLowerCase();
  const baseIsToken0 = t0 === base;
  if (!(baseIsToken0 ? t1 === quote : t0 === quote && t1 === base)) throw new Error("V2_IDENTITY_MISMATCH");
  if (!/^0x[0-9a-f]{192}$/i.test(reserves)) throw new Error("V2_IDENTITY_MISMATCH");
  const r0 = word3(reserves, 0), r1 = word3(reserves, 1);
  return { block: at, baseIsToken0, reserveBase: baseIsToken0 ? r0 : r1, reserveQuote: baseIsToken0 ? r1 : r0 };
}
async function assertRouter(market, readers, block) {
  if (!market.router) throw new Error("V2_ROUTER_MISSING");
  const factory = await readers.call(market.rpcs, market.router, "0xc45a0155", block);
  if (wordAddress2(factory) !== market.factory.toLowerCase()) throw new Error("V2_IDENTITY_MISMATCH");
  return market.router.toLowerCase();
}
async function bestV2Quote(markets, tokenIn, tokenOut, amountIn, readReserves, chainId) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const a = normalize(tokenIn), b2 = normalize(tokenOut);
  if (a === b2) throw new Error("V2_TOKEN_MISMATCH");
  const matching = markets.filter((m) => (chainId === void 0 || m.chainId === chainId) && (m.base.address === a && m.quote.address === b2 || m.base.address === b2 && m.quote.address === a));
  const quotes = (await Promise.all(matching.map(async (m) => {
    const o = orient(m, a, b2);
    const { reserveBase, reserveQuote } = await readReserves(m);
    const [rIn, rOut] = o.baseIsIn ? [reserveBase, reserveQuote] : [reserveQuote, reserveBase];
    if (rIn <= 0n || rOut <= 0n) return null;
    const amountOut = v2AmountOut(amountIn, rIn, rOut, m.feeBps);
    const priceImpactBps = Number(amountIn * 10000n / (rIn + amountIn));
    return { marketId: m.id, label: m.label, chainId: m.chainId, feeBps: m.feeBps, tokenIn: o.tokenIn, tokenOut: o.tokenOut, amountIn, amountOut, priceImpactBps, best: false };
  }))).filter((q) => q !== null);
  quotes.sort((x, y) => x.chainId - y.chainId || (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
  const seen = /* @__PURE__ */ new Set();
  for (const q of quotes) if (!seen.has(q.chainId)) {
    seen.add(q.chainId);
    q.best = true;
  }
  return quotes;
}
function assertExecutionChain(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function assertCalldata(plan) {
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw new Error("V2_CALLDATA_MISMATCH");
  const [amountIn, amountOutMin, path, to, deadline] = parsed.args;
  const r = plan.route;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline) || path.length !== 2 || !same(path[0], r.tokenIn) || !same(path[1], r.tokenOut) || !same(to, r.recipient) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw new Error("V2_CALLDATA_MISMATCH");
}
function fingerprint(plan, reserves) {
  const r = plan.route;
  return keccak256(toUtf8Bytes(JSON.stringify(["realdex.v2-quote.v1", plan.chainId, plan.swap.to.toLowerCase(), r.factory, r.pair, r.tokenIn, r.tokenOut, r.amountIn.toString(), plan.amountOutMin.toString(), plan.expectedOut.toString(), plan.deadline, r.recipient, r.feeBps, r.block, reserves.reserveBase.toString(), reserves.reserveQuote.toString()])));
}
async function buildV2SwapPlan(input) {
  const { market, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(market.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V2_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V2_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  if (recipient === ZERO) throw new Error("V2_ADDRESS_INVALID");
  const o = orient(market, input.tokenIn);
  if (!market.router) throw new Error("V2_ROUTER_MISSING");
  const block = await readers.head(market.rpcs);
  const [router, state] = await Promise.all([assertRouter(market, readers, block), readV2PairState(market, readers, block)]);
  const [rIn, rOut] = o.baseIsIn ? [state.reserveBase, state.reserveQuote] : [state.reserveQuote, state.reserveBase];
  const expectedOut = v2AmountOut(amountIn, rIn, rOut, market.feeBps);
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const data = ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, [o.tokenIn, o.tokenOut], recipient, deadline]);
  const base = {
    chainId: market.chainId,
    approval: { token: o.tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { marketId: market.id, rpcs: [...market.rpcs], factory: market.factory.toLowerCase(), pair: market.pair.toLowerCase(), tokenIn: o.tokenIn, tokenOut: o.tokenOut, amountIn, recipient, feeBps: market.feeBps, slippageBps, block }
  };
  const plan = { ...base, quoteFingerprint: fingerprint(base, state) };
  assertCalldata(plan);
  return plan;
}
async function revalidateV2SwapPlan(plan, readers) {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  const r = plan.route;
  const view = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, pair: r.pair, base: { address: r.tokenIn }, quote: { address: r.tokenOut }, router: plan.swap.to };
  const block = await readers.head(r.rpcs);
  const [, state] = await Promise.all([assertRouter(view, readers, block), readV2PairState(view, readers, block)]);
  const expectedOut = v2AmountOut(r.amountIn, state.reserveBase, state.reserveQuote, r.feeBps);
  if (expectedOut < plan.amountOutMin) throw new Error("V2_QUOTE_BELOW_MINIMUM");
  return { expectedOut, block };
}
var otherToken = (m, token2) => {
  const b2 = m.base.address.toLowerCase(), q = m.quote.address.toLowerCase();
  return token2 === b2 ? q : token2 === q ? b2 : null;
};
function quoteLegs(legs, amountIn) {
  let amount = amountIn, keep = 10000n;
  const legQuotes = [];
  for (const { market: m, tokenIn: t, reserves } of legs) {
    const o = orient(m, t);
    const [rIn, rOut] = o.baseIsIn ? [reserves.reserveBase, reserves.reserveQuote] : [reserves.reserveQuote, reserves.reserveBase];
    if (rIn <= 0n || rOut <= 0n || amount <= 0n) return null;
    const out = v2AmountOut(amount, rIn, rOut, m.feeBps);
    if (out <= 0n) return null;
    const impact = amount * 10000n / (rIn + amount);
    keep = keep * (10000n - impact) / 10000n;
    legQuotes.push({ marketId: m.id, pair: m.pair.toLowerCase(), tokenIn: o.tokenIn, tokenOut: o.tokenOut, feeBps: m.feeBps, amountIn: amount, amountOut: out, priceImpactBps: Number(impact) });
    amount = out;
  }
  const first = legs[0].market;
  return {
    id: legQuotes.map((l) => l.marketId).join("+"),
    chainId: first.chainId,
    factory: first.factory.toLowerCase(),
    router: first.router ? first.router.toLowerCase() : null,
    path: [legQuotes[0].tokenIn, ...legQuotes.map((l) => l.tokenOut)],
    legs: legQuotes.map((l) => l.marketId),
    legQuotes,
    tokenIn: legQuotes[0].tokenIn,
    tokenOut: legQuotes[legQuotes.length - 1].tokenOut,
    amountIn,
    amountOut: amount,
    priceImpactBps: Number(10000n - keep),
    hops: legs.length === 1 ? 1 : 2,
    best: false
  };
}
async function bestV2Route(markets, tokenIn, tokenOut, amountIn, readReserves, chainId) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const a = normalize(tokenIn), b2 = normalize(tokenOut);
  if (a === b2) throw new Error("V2_TOKEN_MISMATCH");
  const scoped = markets.filter((m) => chainId === void 0 || m.chainId === chainId);
  const candidates = [];
  for (const m of scoped) {
    const x = otherToken(m, a);
    if (x === null) continue;
    if (x === b2) {
      candidates.push([{ market: m, tokenIn: a }]);
      continue;
    }
    if (!m.router) continue;
    for (const n2 of scoped) {
      if (n2 === m || n2.chainId !== m.chainId || !n2.router || n2.router.toLowerCase() !== m.router.toLowerCase() || n2.factory.toLowerCase() !== m.factory.toLowerCase()) continue;
      if (otherToken(n2, x) === b2) candidates.push([{ market: m, tokenIn: a }, { market: n2, tokenIn: x }]);
    }
  }
  const reads = /* @__PURE__ */ new Map();
  const read = (m) => {
    let p = reads.get(m);
    if (!p) {
      p = readReserves(m);
      reads.set(m, p);
    }
    return p;
  };
  const routes = (await Promise.all(candidates.map(async (legs) => quoteLegs(await Promise.all(legs.map(async (l) => ({ ...l, reserves: await read(l.market) }))), amountIn)))).filter((q) => q !== null);
  routes.sort((x, y) => x.chainId - y.chainId || (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const seen = /* @__PURE__ */ new Set();
  for (const q of routes) if (!seen.has(q.chainId)) {
    seen.add(q.chainId);
    q.best = true;
  }
  return routes;
}
function assertRouteCalldata(plan) {
  const r = plan.route;
  if (r.legs.length < 1 || r.legs.length > 2 || r.path.length !== r.legs.length + 1) throw new Error("V2_CALLDATA_MISMATCH");
  r.legs.forEach((leg, i) => {
    if (!same(leg.tokenIn, r.path[i]) || !same(leg.tokenOut, r.path[i + 1])) throw new Error("V2_CALLDATA_MISMATCH");
  });
  if (new Set(r.path.map((t) => t.toLowerCase())).size !== r.path.length) throw new Error("V2_CALLDATA_MISMATCH");
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw new Error("V2_CALLDATA_MISMATCH");
  const [amountIn, amountOutMin, path, to, deadline] = parsed.args;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline) || path.length !== r.path.length || path.some((p, i) => !same(p, r.path[i])) || !same(path[0], r.tokenIn) || !same(path[path.length - 1], r.tokenOut) || !same(to, r.recipient) || !same(plan.swap.to, plan.approval.spender) || !same(plan.swap.to, r.router) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw new Error("V2_CALLDATA_MISMATCH");
}
async function proveRoute(legs, chainId, factory, router, amountIn, readers) {
  const block = Math.min(...await Promise.all(legs.map((l) => readers.head(l.rpcs))));
  const views = legs.map((l) => ({ chainId, rpcs: l.rpcs, factory, pair: l.pair, base: { address: l.tokenIn }, quote: { address: l.tokenOut }, router }));
  const states = await Promise.all(views.map(async (v) => {
    const [, state] = await Promise.all([assertRouter(v, readers, block), readV2PairState(v, readers, block)]);
    return state;
  }));
  let amount = amountIn;
  states.forEach((s, i) => {
    amount = v2AmountOut(amount, s.reserveBase, s.reserveQuote, legs[i].feeBps);
  });
  return { block, out: amount, states };
}
async function buildV2RoutePlan(input) {
  const { legs: markets, amountIn, slippageBps, nowSeconds, readers } = input;
  if (markets.length < 1 || markets.length > 2) throw new Error("V2_ROUTE_INVALID");
  const first = markets[0];
  assertExecutionChain(first.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V2_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V2_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  if (recipient === ZERO) throw new Error("V2_ADDRESS_INVALID");
  if (!first.router) throw new Error("V2_ROUTER_MISSING");
  const router = first.router.toLowerCase(), factory = first.factory.toLowerCase();
  const legs = [];
  let token2 = normalize(input.tokenIn);
  for (const m of markets) {
    if (m.chainId !== first.chainId || m.factory.toLowerCase() !== factory || !m.router || m.router.toLowerCase() !== router) throw new Error("V2_ROUTE_INVALID");
    const o = orient(m, token2);
    legs.push({ marketId: m.id, rpcs: [...m.rpcs], pair: m.pair.toLowerCase(), tokenIn: o.tokenIn, tokenOut: o.tokenOut, feeBps: m.feeBps });
    token2 = o.tokenOut;
  }
  const path = [legs[0].tokenIn, ...legs.map((l) => l.tokenOut)];
  if (new Set(path).size !== path.length) throw new Error("V2_ROUTE_INVALID");
  const { block, out: expectedOut, states } = await proveRoute(legs, first.chainId, factory, router, amountIn, readers);
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const data = ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, path, recipient, deadline]);
  const base = {
    chainId: first.chainId,
    approval: { token: path[0], spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { legs, factory, router, path, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v2-route-quote.v1", base.chainId, router, factory, path, legs.map((l) => [l.pair, l.feeBps]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block, states.map((s) => [s.reserveBase.toString(), s.reserveQuote.toString()])])));
  const plan = { ...base, quoteFingerprint };
  assertRouteCalldata(plan);
  return plan;
}
async function revalidateV2RoutePlan(plan, readers) {
  assertExecutionChain(plan.chainId);
  assertRouteCalldata(plan);
  const r = plan.route;
  const { block, out } = await proveRoute(r.legs, plan.chainId, r.factory, r.router, r.amountIn, readers);
  if (out < plan.amountOutMin) throw new Error("V2_QUOTE_BELOW_MINIMUM");
  return { expectedOut: out, block };
}

// ../engine/cctp-v2.ts
var IRIS_MAINNET = "https://iris-api.circle.com";
var IRIS_TESTNET = "https://iris-api-sandbox.circle.com";
var TM_MAINNET = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d";
var MT_MAINNET = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64";
var TM_TESTNET = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
var MT_TESTNET = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275";
var chain = (c) => Object.freeze({ ...c, rpcs: Object.freeze([...c.rpcs]) });
var CCTP_V2_CHAINS = Object.freeze({
  8453: chain({ network: "mainnet", chainId: 8453, domain: 6, usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"], irisHost: IRIS_MAINNET }),
  42161: chain({ network: "mainnet", chainId: 42161, domain: 3, usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  1: chain({ network: "mainnet", chainId: 1, domain: 0, usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"], irisHost: IRIS_MAINNET }),
  10: chain({ network: "mainnet", chainId: 10, domain: 2, usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://mainnet.optimism.io", "https://1rpc.io/op", "https://optimism-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  130: chain({ network: "mainnet", chainId: 130, domain: 10, usdc: "0x078D782b760474a361dDA0AF3839290b0EF57AD6", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://mainnet.unichain.org", "https://unichain-rpc.publicnode.com", "https://unichain.drpc.org"], irisHost: IRIS_MAINNET }),
  137: chain({ network: "mainnet", chainId: 137, domain: 7, usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://polygon.drpc.org", "https://1rpc.io/matic", "https://polygon-bor-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  143: chain({ network: "mainnet", chainId: 143, domain: 15, usdc: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.monad.xyz", "https://monad-mainnet.drpc.org"], irisHost: IRIS_MAINNET }),
  146: chain({ network: "mainnet", chainId: 146, domain: 13, usdc: "0x29219dd400f2Bf60E5a23d13Be72B486D4038894", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.soniclabs.com", "https://sonic-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  480: chain({ network: "mainnet", chainId: 480, domain: 14, usdc: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://worldchain-mainnet.g.alchemy.com/public", "https://480.rpc.thirdweb.com", "https://worldchain.drpc.org"], irisHost: IRIS_MAINNET }),
  999: chain({ network: "mainnet", chainId: 999, domain: 19, usdc: "0xb88339CB7199b77E23DB6E890353E22632Ba630f", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid.drpc.org"], irisHost: IRIS_MAINNET }),
  1329: chain({ network: "mainnet", chainId: 1329, domain: 16, usdc: "0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://evm-rpc.sei-apis.com", "https://sei-evm-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  43114: chain({ network: "mainnet", chainId: 43114, domain: 1, usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"], irisHost: IRIS_MAINNET }),
  59144: chain({ network: "mainnet", chainId: 59144, domain: 11, usdc: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://1rpc.io/linea"], irisHost: IRIS_MAINNET }),
  84532: chain({ network: "testnet", chainId: 84532, domain: 6, usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", tokenMessenger: TM_TESTNET, messageTransmitter: MT_TESTNET, rpcs: ["https://base-sepolia-rpc.publicnode.com", "https://sepolia.base.org"], irisHost: IRIS_TESTNET }),
  421614: chain({ network: "testnet", chainId: 421614, domain: 3, usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d", tokenMessenger: TM_TESTNET, messageTransmitter: MT_TESTNET, rpcs: ["https://sepolia-rollup.arbitrum.io/rpc", "https://arbitrum-sepolia-rpc.publicnode.com"], irisHost: IRIS_TESTNET })
});
var CCTP_FINALITY = Object.freeze({ standard: 2e3, fast: 1e3 });
var CCTP_FAST_MARGIN_MILLI_BPS = 500n;
var CCTP_FEE_MAX_AGE_SECONDS = 300;
var MILLI_BPS_PER_UNIT = 10000000n;
var MAX_FEE_MILLI_BPS = 1e5;
var MAX_IRIS_BYTES = 1e6;
var MESSAGE_HEADER_BYTES = 148;
var MESSAGE_BODY_BYTES = 228;
var MESSAGE_BYTES = MESSAGE_HEADER_BYTES + MESSAGE_BODY_BYTES;
var ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
var ERC20 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
var TOKEN_MESSENGER = new Interface(["function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)"]);
var TRANSMITTER = new Interface(["function receiveMessage(bytes message, bytes attestation) returns (bool)"]);
var SEL = {
  decimals: "0x313ce567",
  localMessageTransmitter: "0x2c121921",
  localDomain: "0x8d3638f4",
  usedNonces: "0xfeb61724"
};
var word4 = (value) => value.replace(/^0x/, "").padStart(64, "0");
var wordAddress3 = (value) => {
  if (!/^0x[0-9a-f]{64}$/i.test(value) || !/^0{24}/.test(value.slice(2))) throw new Error("CCTP_IDENTITY_MISMATCH");
  return "0x" + value.slice(26).toLowerCase();
};
var wordNumber = (value) => {
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error("CCTP_IDENTITY_MISMATCH");
  return BigInt(value);
};
var lower = (a) => a.toLowerCase();
function assertKnownChain(value) {
  const known = CCTP_V2_CHAINS[value?.chainId];
  if (!known || known !== value) throw new Error("CCTP_CHAIN_UNKNOWN");
  return known;
}
function addressToBytes32(address12) {
  const a = getAddress(address12);
  if (a === ZERO_ADDRESS) throw new Error("CCTP_PLAN_INVALID");
  return "0x" + "0".repeat(24) + a.slice(2).toLowerCase();
}
async function verifyCctpChain(target, readers) {
  const c = assertKnownChain(target);
  try {
    if (await readers.chainId([...c.rpcs]) !== c.chainId) throw new Error("CCTP_IDENTITY_MISMATCH");
    const block = await readers.head([...c.rpcs]);
    const read = (to, data) => readers.call([...c.rpcs], to, data, block);
    const [localTransmitter, domain, decimals] = await Promise.all([
      read(c.tokenMessenger, SEL.localMessageTransmitter),
      read(c.messageTransmitter, SEL.localDomain),
      read(c.usdc, SEL.decimals)
    ]);
    if (wordAddress3(localTransmitter) !== lower(c.messageTransmitter)) throw new Error("CCTP_IDENTITY_MISMATCH");
    if (wordNumber(domain) !== BigInt(c.domain)) throw new Error("CCTP_IDENTITY_MISMATCH");
    if (wordNumber(decimals) !== 6n) throw new Error("CCTP_IDENTITY_MISMATCH");
    return { chainId: c.chainId, domain: c.domain, block };
  } catch (error) {
    if (error?.message === "CCTP_IDENTITY_MISMATCH") throw error;
    throw new Error("CCTP_IDENTITY_MISMATCH");
  }
}
function parseCctpFees(body, sourceDomain, destinationDomain, readAt) {
  if (!Array.isArray(body) || body.length < 1 || body.length > 2) throw new Error("CCTP_FEE_INVALID");
  const milliBps = {};
  for (const entry2 of body) {
    if (typeof entry2 !== "object" || entry2 === null || Array.isArray(entry2)) throw new Error("CCTP_FEE_INVALID");
    const keys = Object.keys(entry2).sort();
    if (keys.length !== 2 || keys[0] !== "finalityThreshold" || keys[1] !== "minimumFee") throw new Error("CCTP_FEE_INVALID");
    const { finalityThreshold, minimumFee } = entry2;
    if (typeof minimumFee !== "number" || !Number.isFinite(minimumFee) || minimumFee < 0) throw new Error("CCTP_FEE_INVALID");
    const scaled2 = Math.round(minimumFee * 1e3);
    if (scaled2 > MAX_FEE_MILLI_BPS || Math.abs(scaled2 / 1e3 - minimumFee) > 1e-9) throw new Error("CCTP_FEE_INVALID");
    const speed = finalityThreshold === CCTP_FINALITY.fast ? "fast" : finalityThreshold === CCTP_FINALITY.standard ? "standard" : null;
    if (!speed || milliBps[speed] !== void 0) throw new Error("CCTP_FEE_INVALID");
    milliBps[speed] = BigInt(scaled2);
  }
  return { sourceDomain, destinationDomain, readAt, milliBps };
}
async function readCctpFees(source, destination, fetchImpl = fetch) {
  const src = assertKnownChain(source), dst = assertKnownChain(destination);
  assertSameNetwork(src, dst);
  const url = `${src.irisHost}/v2/burn/USDC/fees/${src.domain}/${dst.domain}`;
  const text = await irisGet(url, fetchImpl, "CCTP_FEE_INVALID");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("CCTP_FEE_INVALID");
  }
  return parseCctpFees(body, src.domain, dst.domain, Math.floor(Date.now() / 1e3));
}
function cctpMaxFee(amount, speed, fees) {
  if (typeof amount !== "bigint" || amount <= 0n) throw new Error("CCTP_PLAN_INVALID");
  const published = fees.milliBps[speed];
  if (published === void 0) throw new Error("CCTP_FEE_INVALID");
  const rate = speed === "fast" ? published + CCTP_FAST_MARGIN_MILLI_BPS : published;
  return (amount * rate + MILLI_BPS_PER_UNIT - 1n) / MILLI_BPS_PER_UNIT;
}
function formatUsdc(units2) {
  const whole = units2 / 1000000n, frac = (units2 % 1000000n).toString().padStart(6, "0");
  return `${whole}.${frac}`;
}
async function irisGet(url, fetchImpl, failure) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1e4);
  try {
    const response = await fetchImpl(url, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
    const text = await response.text();
    if (!response.ok || text.length > MAX_IRIS_BYTES) throw new Error(failure);
    return text;
  } catch {
    throw new Error(failure);
  } finally {
    clearTimeout(timer);
  }
}
function assertSameNetwork(a, b2) {
  if (a.network !== b2.network) throw new Error("CCTP_NETWORK_MIX");
  if (a.chainId === b2.chainId) throw new Error("CCTP_PLAN_INVALID");
}
async function buildCctpBurnPlan(input) {
  const from = assertKnownChain(input.from), to = assertKnownChain(input.to);
  assertSameNetwork(from, to);
  const { amount, speed, readers, fees } = input;
  if (speed !== "standard" && speed !== "fast") throw new Error("CCTP_PLAN_INVALID");
  if (typeof amount !== "bigint" || amount <= 0n) throw new Error("CCTP_PLAN_INVALID");
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1e3);
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error("CCTP_PLAN_INVALID");
  if (fees.sourceDomain !== from.domain || fees.destinationDomain !== to.domain) throw new Error("CCTP_FEE_INVALID");
  if (!(fees.readAt <= now + 60) || now - fees.readAt > CCTP_FEE_MAX_AGE_SECONDS) throw new Error("CCTP_FEE_INVALID");
  const recipient = getAddress(input.recipient), burner = getAddress(input.burner);
  if (recipient === ZERO_ADDRESS || burner === ZERO_ADDRESS) throw new Error("CCTP_PLAN_INVALID");
  const maxFee = cctpMaxFee(amount, speed, fees);
  if (maxFee >= amount) throw new Error("CCTP_PLAN_INVALID");
  const [source, destination] = await Promise.all([verifyCctpChain(from, readers), verifyCctpChain(to, readers)]);
  const minFinalityThreshold = CCTP_FINALITY[speed];
  const approvalData = ERC20.encodeFunctionData("approve", [from.tokenMessenger, amount]);
  const burnData = TOKEN_MESSENGER.encodeFunctionData("depositForBurn", [amount, to.domain, addressToBytes32(recipient), from.usdc, ZeroHash, maxFee, minFinalityThreshold]);
  const plan = {
    network: from.network,
    sourceChainId: from.chainId,
    destinationChainId: to.chainId,
    sourceDomain: from.domain,
    destinationDomain: to.domain,
    speed,
    minFinalityThreshold,
    burner,
    recipient,
    amount,
    maxFee,
    feeDisplay: formatUsdc(maxFee),
    minReceived: amount - maxFee,
    approval: { to: from.usdc, spender: from.tokenMessenger, amount, data: approvalData, value: 0n },
    burn: { to: from.tokenMessenger, data: burnData, value: 0n },
    verifiedAt: { source: source.block, destination: destination.block },
    createdAt: now
  };
  assertCctpBurnCalldata(plan);
  return plan;
}
function assertCctpBurnCalldata(plan) {
  const from = CCTP_V2_CHAINS[plan.sourceChainId], to = CCTP_V2_CHAINS[plan.destinationChainId];
  if (!from || !to || from.network !== to.network || from.network !== plan.network) throw new Error("CCTP_PLAN_INVALID");
  try {
    const approve = ERC20.decodeFunctionData("approve", plan.approval.data);
    const burn = TOKEN_MESSENGER.decodeFunctionData("depositForBurn", plan.burn.data);
    const ok = lower(plan.approval.to) === lower(from.usdc) && lower(plan.approval.spender) === lower(from.tokenMessenger) && lower(approve[0]) === lower(from.tokenMessenger) && approve[1] === plan.amount && plan.approval.amount === plan.amount && plan.approval.value === 0n && lower(plan.burn.to) === lower(from.tokenMessenger) && plan.burn.value === 0n && burn[0] === plan.amount && burn[1] === BigInt(to.domain) && burn[2] === addressToBytes32(plan.recipient) && lower(burn[3]) === lower(from.usdc) && burn[4] === ZeroHash && burn[5] === plan.maxFee && burn[6] === BigInt(CCTP_FINALITY[plan.speed]) && plan.minFinalityThreshold === CCTP_FINALITY[plan.speed] && plan.amount > 0n && plan.maxFee < plan.amount && plan.sourceDomain === from.domain && plan.destinationDomain === to.domain;
    if (!ok) throw new Error("CCTP_PLAN_INVALID");
  } catch {
    throw new Error("CCTP_PLAN_INVALID");
  }
}
async function waitForCctpAttestation(input) {
  const from = assertKnownChain(input.from);
  if (!/^0x[0-9a-fA-F]{64}$/.test(input.txHash)) throw new Error("CCTP_ATTESTATION_INVALID");
  const fetchImpl = input.fetchImpl ?? fetch;
  const pollMs = input.pollMs ?? 5e3, timeoutMs = input.timeoutMs ?? 20 * 6e4;
  const url = `${from.irisHost}/v2/messages/${from.domain}?transactionHash=${input.txHash}`;
  const deadline = Date.now() + timeoutMs;
  for (; ; ) {
    const found = await readAttestationOnce(url, fetchImpl);
    if (found) return found;
    if (Date.now() + pollMs > deadline) throw new Error("CCTP_ATTESTATION_TIMEOUT");
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
async function readAttestationOnce(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1e4);
  let text;
  try {
    const response = await fetchImpl(url, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
    if (response.status === 404) return null;
    text = await response.text();
    if (response.status === 429 || response.status >= 500) return null;
    if (!response.ok || text.length > MAX_IRIS_BYTES) throw new Error("CCTP_ATTESTATION_INVALID");
  } catch (error) {
    if (error?.message === "CCTP_ATTESTATION_INVALID") throw error;
    return null;
  } finally {
    clearTimeout(timer);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("CCTP_ATTESTATION_INVALID");
  }
  const messages = body?.messages;
  if (!Array.isArray(messages)) throw new Error("CCTP_ATTESTATION_INVALID");
  if (messages.length === 0) return null;
  if (messages.length !== 1) throw new Error("CCTP_ATTESTATION_AMBIGUOUS");
  const m = messages[0];
  if (typeof m !== "object" || m === null) throw new Error("CCTP_ATTESTATION_INVALID");
  if (m.cctpVersion !== void 0 && m.cctpVersion !== 2) throw new Error("CCTP_ATTESTATION_INVALID");
  if (m.status !== "complete") return null;
  if (typeof m.message !== "string" || !isHexBytes(m.message) || hexByteLength(m.message) !== MESSAGE_BYTES) throw new Error("CCTP_ATTESTATION_INVALID");
  if (typeof m.attestation !== "string" || !isHexBytes(m.attestation) || hexByteLength(m.attestation) % 65 !== 0 || hexByteLength(m.attestation) === 0) throw new Error("CCTP_ATTESTATION_INVALID");
  return { message: m.message.toLowerCase(), attestation: m.attestation.toLowerCase(), eventNonce: typeof m.eventNonce === "string" ? m.eventNonce : "" };
}
var isHexBytes = (v) => /^0x(?:[0-9a-fA-F]{2})+$/.test(v);
var hexByteLength = (v) => (v.length - 2) / 2;
function parseCctpV2Message(message) {
  if (typeof message !== "string" || !isHexBytes(message) || hexByteLength(message) !== MESSAGE_BYTES) throw new Error("CCTP_MESSAGE_INVALID");
  const hex2 = message.slice(2).toLowerCase();
  const u = (byteOffset, bytes2) => BigInt("0x" + hex2.slice(byteOffset * 2, (byteOffset + bytes2) * 2));
  const w = (byteOffset) => "0x" + hex2.slice(byteOffset * 2, (byteOffset + 32) * 2);
  const b2 = MESSAGE_HEADER_BYTES;
  const parsed = {
    version: Number(u(0, 4)),
    sourceDomain: Number(u(4, 4)),
    destinationDomain: Number(u(8, 4)),
    nonce: w(12),
    sender: w(44),
    recipient: w(76),
    destinationCaller: w(108),
    minFinalityThreshold: Number(u(140, 4)),
    finalityThresholdExecuted: Number(u(144, 4)),
    body: { version: Number(u(b2, 4)), burnToken: w(b2 + 4), mintRecipient: w(b2 + 36), amount: u(b2 + 68, 32), messageSender: w(b2 + 100), maxFee: u(b2 + 132, 32), feeExecuted: u(b2 + 164, 32), expirationBlock: u(b2 + 196, 32) }
  };
  if (parsed.version !== 1 || parsed.body.version !== 1) throw new Error("CCTP_MESSAGE_INVALID");
  return parsed;
}
var bytes32Address = (value) => /^0x0{24}[0-9a-f]{40}$/.test(value) ? getAddress("0x" + value.slice(26)) : null;
function verifyCctpMessage(message, plan) {
  const from = CCTP_V2_CHAINS[plan.sourceChainId], to = CCTP_V2_CHAINS[plan.destinationChainId];
  if (!from || !to || from.network !== to.network) throw new Error("CCTP_MESSAGE_MISMATCH");
  const m = parseCctpV2Message(message);
  const fail3 = () => {
    throw new Error("CCTP_MESSAGE_MISMATCH");
  };
  if (m.sourceDomain !== from.domain || m.destinationDomain !== to.domain) fail3();
  if (m.nonce === ZeroHash) fail3();
  if (m.sender !== addressToBytes32(from.tokenMessenger) || m.recipient !== addressToBytes32(to.tokenMessenger)) fail3();
  if (m.destinationCaller !== ZeroHash) fail3();
  if (m.minFinalityThreshold !== plan.minFinalityThreshold) fail3();
  if (m.finalityThresholdExecuted !== 1e3 && m.finalityThresholdExecuted !== 2e3) fail3();
  if (m.finalityThresholdExecuted < m.minFinalityThreshold) fail3();
  if (m.body.burnToken !== addressToBytes32(from.usdc)) fail3();
  if (m.body.mintRecipient !== addressToBytes32(plan.recipient)) fail3();
  if (m.body.amount !== plan.amount) fail3();
  if (m.body.messageSender !== addressToBytes32(plan.burner)) fail3();
  if (m.body.maxFee !== plan.maxFee) fail3();
  if (m.body.feeExecuted > plan.maxFee) fail3();
  return m;
}
async function buildCctpMintPlan(input) {
  const to = assertKnownChain(input.to);
  const { readers } = input;
  if (typeof input.attestation !== "string" || !isHexBytes(input.attestation) || hexByteLength(input.attestation) % 65 !== 0) throw new Error("CCTP_ATTESTATION_INVALID");
  const parsed = input.plan ? verifyCctpMessage(input.message, input.plan) : parseCctpV2Message(input.message);
  if (input.plan && input.plan.destinationChainId !== to.chainId) throw new Error("CCTP_MESSAGE_MISMATCH");
  const source = Object.values(CCTP_V2_CHAINS).find((c) => c.network === to.network && c.domain === parsed.sourceDomain && c.chainId !== to.chainId);
  const recipient = bytes32Address(parsed.body.mintRecipient);
  if (!source || parsed.destinationDomain !== to.domain || parsed.sender !== addressToBytes32(source.tokenMessenger) || parsed.recipient !== addressToBytes32(to.tokenMessenger) || parsed.body.burnToken !== addressToBytes32(source.usdc) || !recipient || recipient === ZERO_ADDRESS || parsed.nonce === ZeroHash) throw new Error("CCTP_MESSAGE_MISMATCH");
  if (parsed.destinationCaller !== ZeroHash || parsed.body.feeExecuted > parsed.body.maxFee || parsed.body.feeExecuted >= parsed.body.amount) throw new Error("CCTP_MESSAGE_MISMATCH");
  const proof = await verifyCctpChain(to, readers);
  const used = wordNumber(await readers.call([...to.rpcs], to.messageTransmitter, SEL.usedNonces + word4(parsed.nonce), proof.block));
  if (used === 1n) throw new Error("CCTP_ALREADY_RECEIVED");
  if (used !== 0n) throw new Error("CCTP_IDENTITY_MISMATCH");
  const data = TRANSMITTER.encodeFunctionData("receiveMessage", [lower(input.message), lower(input.attestation)]);
  const decoded = TRANSMITTER.decodeFunctionData("receiveMessage", data);
  if (lower(decoded[0]) !== lower(input.message) || lower(decoded[1]) !== lower(input.attestation)) throw new Error("CCTP_PLAN_INVALID");
  return {
    chainId: to.chainId,
    domain: to.domain,
    nonce: parsed.nonce,
    recipient,
    amount: parsed.body.amount,
    feeExecuted: parsed.body.feeExecuted,
    expectedMinted: parsed.body.amount - parsed.body.feeExecuted,
    mint: { to: to.messageTransmitter, data, value: 0n },
    verifiedAt: proof.block
  };
}
var liveCctpReaders = (fetchImpl = fetch) => liveV2Readers(fetchImpl);
function encodeCctpV2Message(m) {
  const u = (value, bytes2) => BigInt(value).toString(16).padStart(bytes2 * 2, "0");
  const w = (value) => value.slice(2).padStart(64, "0");
  return "0x" + u(m.version, 4) + u(m.sourceDomain, 4) + u(m.destinationDomain, 4) + w(m.nonce) + w(m.sender) + w(m.recipient) + w(m.destinationCaller) + u(m.minFinalityThreshold, 4) + u(m.finalityThresholdExecuted, 4) + u(m.body.version, 4) + w(m.body.burnToken) + w(m.body.mintRecipient) + u(m.body.amount, 32) + w(m.body.messageSender) + u(m.body.maxFee, 32) + u(m.body.feeExecuted, 32) + u(m.body.expirationBlock, 32);
}

// ../engine/v2-journal.ts
var V2_JOURNAL_KEY = "realdex.v2-journal.v1";
var V2_JOURNAL_MAX = 50;
var V2_JOURNAL_STATUSES = ["approving", "approval-confirmed", "swapping", "confirmed", "failed", "unknown"];
var REQUIRED = ["id", "createdAt", "chainId", "rpcs", "marketIds", "path", "amountIn", "amountOutMin", "expectedOut", "status"];
var ALLOWED = /* @__PURE__ */ new Set([...REQUIRED, "approvalHash", "swapHash"]);
var DECIMAL = /^(0|[1-9][0-9]{0,77})(\.[0-9]{1,77})?$/;
var HASH = /^0x[0-9a-f]{64}$/;
var ADDRESS = /^0x[0-9a-f]{40}$/;
var NEXT = {
  approving: ["approval-confirmed", "swapping", "failed", "unknown"],
  "approval-confirmed": ["swapping", "failed", "unknown"],
  swapping: ["confirmed", "failed", "unknown"],
  unknown: ["approval-confirmed", "swapping", "confirmed", "failed"],
  confirmed: [],
  failed: []
};
function canTransition(from, to) {
  return from === to ? NEXT[from].length > 0 : NEXT[from].includes(to);
}
function parseV2Entry(value) {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const item = value;
    if (Object.keys(item).some((key) => !ALLOWED.has(key)) || REQUIRED.some((key) => !(key in item))) return null;
    if (typeof item.id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(item.id)) return null;
    if (!Number.isSafeInteger(item.createdAt) || item.createdAt <= 0) return null;
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) return null;
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) return null;
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    if (!Array.isArray(item.marketIds) || item.marketIds.length < 1 || item.marketIds.length > 8 || item.marketIds.some((m) => typeof m !== "string" || !/^[a-z0-9-]{1,48}$/.test(m))) return null;
    if (!Array.isArray(item.path) || item.path.length < 2 || item.path.length > 9 || item.path.some((a) => typeof a !== "string" || !ADDRESS.test(a))) return null;
    for (const key of ["amountIn", "amountOutMin", "expectedOut"]) if (typeof item[key] !== "string" || !DECIMAL.test(item[key])) return null;
    if (!V2_JOURNAL_STATUSES.includes(item.status)) return null;
    const out = {
      id: item.id,
      createdAt: item.createdAt,
      chainId: item.chainId,
      rpcs,
      marketIds: [...item.marketIds],
      path: [...item.path],
      amountIn: item.amountIn,
      amountOutMin: item.amountOutMin,
      expectedOut: item.expectedOut,
      status: item.status
    };
    for (const key of ["approvalHash", "swapHash"]) {
      if (!(key in item)) continue;
      if (typeof item[key] !== "string" || !HASH.test(item[key])) return null;
      out[key] = item[key];
    }
    return out;
  } catch {
    return null;
  }
}
function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}
function write(entries) {
  try {
    const store = storage();
    if (!store) return false;
    store.setItem(V2_JOURNAL_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}
function readV2Journal() {
  try {
    const store = storage();
    const text = store?.getItem(V2_JOURNAL_KEY);
    if (!text) return [];
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    const seen = /* @__PURE__ */ new Set();
    const entries = [];
    for (const row of parsed) {
      const entry2 = parseV2Entry(row);
      if (entry2 && !seen.has(entry2.id)) {
        seen.add(entry2.id);
        entries.push(entry2);
      }
    }
    return entries.sort((a, b2) => b2.createdAt - a.createdAt).slice(0, V2_JOURNAL_MAX);
  } catch {
    return [];
  }
}
function recordV2Sent(entry2) {
  const clean = parseV2Entry(entry2);
  if (!clean) return false;
  const current = readV2Journal();
  if (current.some((item) => item.id === clean.id)) return false;
  return write([clean, ...current].sort((a, b2) => b2.createdAt - a.createdAt).slice(0, V2_JOURNAL_MAX));
}
function updateV2Journal(id2, patch) {
  const current = readV2Journal();
  const index = current.findIndex((item) => item.id === id2);
  if (index < 0 || !patch || typeof patch !== "object") return null;
  const old = current[index];
  if (Object.keys(patch).some((key) => key !== "status" && key !== "approvalHash" && key !== "swapHash")) return null;
  const next = { ...old };
  if (patch.status !== void 0) {
    if (!V2_JOURNAL_STATUSES.includes(patch.status) || !canTransition(old.status, patch.status)) return null;
    next.status = patch.status;
  }
  for (const key of ["approvalHash", "swapHash"]) {
    if (patch[key] === void 0) continue;
    if (typeof patch[key] !== "string" || !HASH.test(patch[key])) return null;
    if (old[key] !== void 0 && old[key] !== patch[key]) return null;
    next[key] = patch[key];
  }
  const clean = parseV2Entry(next);
  if (!clean) return null;
  current[index] = clean;
  return write(current) ? clean : null;
}
function receiptOf(value, hash) {
  if (!value || typeof value !== "object") return null;
  const r = value;
  if (typeof r.blockHash !== "string" || !HASH.test(r.blockHash.toLowerCase()) || r.status !== "0x1" && r.status !== "0x0") return null;
  if (typeof r.transactionHash === "string" && r.transactionHash.toLowerCase() !== hash) return null;
  return { blockHash: r.blockHash.toLowerCase(), status: r.status };
}
async function refreshV2Entry(entry2, rpcCall) {
  const waiting = entry2.status === "approving" ? "approvalHash" : entry2.status === "swapping" ? "swapHash" : null;
  const hash = waiting ? entry2[waiting] : void 0;
  if (!waiting || !hash) return entry2;
  const answers = await Promise.all(entry2.rpcs.map(async (endpoint) => {
    try {
      return receiptOf(await rpcCall(endpoint, "eth_getTransactionReceipt", [hash]), hash);
    } catch {
      return null;
    }
  }));
  const seen = answers.filter((a) => a !== null), first = seen[0];
  if (!first || seen.length < Math.min(2, answers.length) || seen.some((a) => a.blockHash !== first.blockHash || a.status !== first.status)) return entry2;
  const status = first.status === "0x0" ? "failed" : waiting === "approvalHash" ? "approval-confirmed" : "confirmed";
  const stored2 = updateV2Journal(entry2.id, { status });
  return stored2 ?? { ...entry2, status };
}

// ../engine/market-list.example.json
var market_list_example_default = {
  schema: "realdex.market-list.v2",
  markets: [
    {
      id: "base-univ2-weth-usdc",
      label: "WETH/USDC \xB7 Uniswap V2 \xB7 Base",
      kind: "uniswap-v2",
      chainId: 8453,
      blockSeconds: 2,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
      router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
      feeBps: 30,
      pair: "0x88A43bbDF9D098eEC7bCEda4e2494615dfD9bB9C",
      base: { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
      quote: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 }
    },
    {
      id: "base-sushiv2-weth-usdc",
      label: "WETH/USDC \xB7 SushiSwap V2 \xB7 Base",
      kind: "uniswap-v2",
      chainId: 8453,
      blockSeconds: 2,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0x71524B4f93c58fcbF659783284E38825f0622859",
      router: "0x6BDED42c6DA8FBf0d2bA55B2fa120C5e0c8D7891",
      feeBps: 30,
      pair: "0x2F8818D1B0f3e3E295440c1C0cDDf40aAA21fA87",
      base: { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
      quote: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 }
    },
    {
      id: "base-baseswap-weth-usdc",
      label: "WETH/USDC \xB7 BaseSwap V2 \xB7 Base",
      kind: "uniswap-v2",
      chainId: 8453,
      blockSeconds: 2,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0xFDa619b6d20975be80A10332cD39b9a4b0FAa8BB",
      router: "0x327Df1E6de05895d2ab08513aaDD9313Fe505d86",
      feeBps: 30,
      pair: "0xab067c01c7f5734da168c699ae9d23a4512c9fdb",
      base: { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
      quote: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 }
    },
    {
      id: "base-univ2-cbbtc-weth",
      label: "cbBTC/WETH \xB7 Uniswap V2 \xB7 Base",
      kind: "uniswap-v2",
      chainId: 8453,
      blockSeconds: 2,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
      router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
      feeBps: 30,
      pair: "0x4fe4A5f570B046E3704ACD72fEf6C508a310D3Aa",
      base: { symbol: "cbBTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8 },
      quote: { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18 }
    },
    {
      id: "base-univ2-cbbtc-usdc",
      label: "cbBTC/USDC \xB7 Uniswap V2 \xB7 Base",
      kind: "uniswap-v2",
      chainId: 8453,
      blockSeconds: 2,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6",
      router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
      feeBps: 30,
      pair: "0xE5947C01fb3A4b6703F9416C29fF736285BFD403",
      base: { symbol: "cbBTC", address: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8 },
      quote: { symbol: "USDC", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 }
    },
    {
      id: "arb-univ2-weth-usdc",
      label: "WETH/USDC \xB7 Uniswap V2 \xB7 Arbitrum",
      kind: "uniswap-v2",
      chainId: 42161,
      blockSeconds: 0.25,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      factory: "0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9",
      router: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
      feeBps: 30,
      pair: "0xf64dfe17c8b87f012fcf50fbda1d62bfa148366a",
      base: { symbol: "WETH", address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18 },
      quote: { symbol: "USDC", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 }
    },
    {
      id: "arb-sushiv2-weth-usdc",
      label: "WETH/USDC \xB7 SushiSwap V2 \xB7 Arbitrum",
      kind: "uniswap-v2",
      chainId: 42161,
      blockSeconds: 0.25,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
      router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
      feeBps: 30,
      pair: "0x57b85fef094e10b5eecdf350af688299e9553378",
      base: { symbol: "WETH", address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18 },
      quote: { symbol: "USDC", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 }
    },
    {
      id: "arb-sushiv2-weth-usdce",
      label: "WETH/USDC.e \xB7 SushiSwap V2 \xB7 Arbitrum",
      kind: "uniswap-v2",
      chainId: 42161,
      blockSeconds: 0.25,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
      router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
      feeBps: 30,
      pair: "0x905dfcd5649217c42684f23958568e533c711aa3",
      base: { symbol: "WETH", address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18 },
      quote: { symbol: "USDC.e", address: "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", decimals: 6 }
    },
    {
      id: "eth-univ2-weth-usdc",
      label: "WETH/USDC \xB7 Uniswap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      feeBps: 30,
      pair: "0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc",
      base: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
      quote: { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 }
    },
    {
      id: "eth-sushiv2-weth-usdc",
      label: "WETH/USDC \xB7 SushiSwap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac",
      router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
      feeBps: 30,
      pair: "0x397FF1542f962076d0BFE58eA045FfA2d347ACa0",
      base: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
      quote: { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 }
    },
    {
      id: "polygon-quickv2-wpol-usdce",
      label: "WPOL/USDC.e \xB7 QuickSwap V2 \xB7 Polygon",
      kind: "uniswap-v2",
      chainId: 137,
      blockSeconds: 2,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32",
      router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
      feeBps: 30,
      pair: "0x6e7a5FAFcec6BB1e78bAE2A1F0B612012BF14827",
      base: { symbol: "WPOL", address: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", decimals: 18 },
      quote: { symbol: "USDC.e", address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6 }
    },
    {
      id: "polygon-sushiv2-wpol-usdce",
      label: "WPOL/USDC.e \xB7 SushiSwap V2 \xB7 Polygon",
      kind: "uniswap-v2",
      chainId: 137,
      blockSeconds: 2,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
      router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
      feeBps: 30,
      pair: "0xcd353F79d9FADe311fC3119B841e1f456b54e858",
      base: { symbol: "WPOL", address: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", decimals: 18 },
      quote: { symbol: "USDC.e", address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6 }
    },
    {
      id: "bnb-pancakev2-wbnb-usdt",
      label: "WBNB/USDT \xB7 PancakeSwap V2 \xB7 BNB Chain",
      kind: "uniswap-v2",
      chainId: 56,
      blockSeconds: 3,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
      router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
      feeBps: 25,
      pair: "0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE",
      base: { symbol: "WBNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", decimals: 18 },
      quote: { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 }
    },
    {
      id: "bnb-pancakev2-wbnb-usdc",
      label: "WBNB/USDC \xB7 PancakeSwap V2 \xB7 BNB Chain",
      kind: "uniswap-v2",
      chainId: 56,
      blockSeconds: 3,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
      router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
      feeBps: 25,
      pair: "0xd99c7F6C65857AC913a8f880A4cb84032AB2FC5b",
      base: { symbol: "WBNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", decimals: 18 },
      quote: { symbol: "USDC", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18 }
    },
    {
      id: "avax-joev1-wavax-usdc",
      label: "WAVAX/USDC \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0xf4003F4efBE8691B60249E6afbD307aBE7758adb",
      base: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      quote: { symbol: "USDC", address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", decimals: 6 }
    },
    {
      id: "avax-pangolin-wavax-usdc",
      label: "WAVAX/USDC \xB7 Pangolin V2 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0xefa94DE7a4656D787667C749f7E1223D71E9FD88",
      router: "0xE54Ca86531e17Ef3616d22Ca28b0D458b6C89106",
      feeBps: 30,
      pair: "0x0e0100Ab771E9288e0Aa97e11557E6654C3a9665",
      base: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      quote: { symbol: "USDC", address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", decimals: 6 }
    },
    {
      id: "eth-univ2-weth-usdt",
      label: "WETH/USDT \xB7 Uniswap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      feeBps: 30,
      pair: "0x0d4a11d5EEaaC28EC3F61d100daF4d40471f1852",
      base: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
      quote: { symbol: "USDT", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 }
    },
    {
      id: "eth-univ2-weth-dai",
      label: "WETH/DAI \xB7 Uniswap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      feeBps: 30,
      pair: "0xA478c2975Ab1Ea89e8196811F51A7B7Ade33eB11",
      base: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
      quote: { symbol: "DAI", address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", decimals: 18 }
    },
    {
      id: "eth-univ2-wbtc-weth",
      label: "WBTC/WETH \xB7 Uniswap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      feeBps: 30,
      pair: "0xBb2b8038a1640196FbE3e38816F3e67Cba72D940",
      base: { symbol: "WBTC", address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", decimals: 8 },
      quote: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 }
    },
    {
      id: "eth-univ2-usdt-usdc",
      label: "USDT/USDC \xB7 Uniswap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      feeBps: 30,
      pair: "0x3041CbD36888bECc7bbCBc0045E3B1f144466f5f",
      base: { symbol: "USDT", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
      quote: { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 }
    },
    {
      id: "eth-univ2-dai-usdc",
      label: "DAI/USDC \xB7 Uniswap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f",
      router: "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      feeBps: 30,
      pair: "0xAE461cA67B15dc8dc81CE7615e0320dA1A9aB8D5",
      base: { symbol: "DAI", address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", decimals: 18 },
      quote: { symbol: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 }
    },
    {
      id: "eth-sushiv2-weth-usdt",
      label: "WETH/USDT \xB7 SushiSwap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac",
      router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
      feeBps: 30,
      pair: "0x06da0fd433C1A5d7a4faa01111c044910A184553",
      base: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
      quote: { symbol: "USDT", address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 }
    },
    {
      id: "eth-sushiv2-weth-dai",
      label: "WETH/DAI \xB7 SushiSwap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac",
      router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
      feeBps: 30,
      pair: "0xC3D03e4F041Fd4cD388c549Ee2A29a9E5075882f",
      base: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
      quote: { symbol: "DAI", address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", decimals: 18 }
    },
    {
      id: "eth-sushiv2-wbtc-weth",
      label: "WBTC/WETH \xB7 SushiSwap V2 \xB7 Ethereum",
      kind: "uniswap-v2",
      chainId: 1,
      blockSeconds: 12,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0xC0AEe478e3658e2610c5F7A4A2E1777cE9e4f2Ac",
      router: "0xd9e1cE17f2641f24aE83637ab66a2cca9C378B9F",
      feeBps: 30,
      pair: "0xCEfF51756c56CeFFCA006cD410B03FFC46dd3a58",
      base: { symbol: "WBTC", address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", decimals: 8 },
      quote: { symbol: "WETH", address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 }
    },
    {
      id: "polygon-quickv2-wpol-usdt",
      label: "WPOL/USDT \xB7 QuickSwap V2 \xB7 Polygon",
      kind: "uniswap-v2",
      chainId: 137,
      blockSeconds: 2,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32",
      router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
      feeBps: 30,
      pair: "0x604229c960e5CACF2aaEAc8Be68Ac07BA9dF81c3",
      base: { symbol: "WPOL", address: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", decimals: 18 },
      quote: { symbol: "USDT", address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6 }
    },
    {
      id: "polygon-quickv2-wbtc-usdce",
      label: "WBTC/USDC.e \xB7 QuickSwap V2 \xB7 Polygon",
      kind: "uniswap-v2",
      chainId: 137,
      blockSeconds: 2,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32",
      router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
      feeBps: 30,
      pair: "0xF6a637525402643B0654a54bEAd2Cb9A83C8B498",
      base: { symbol: "WBTC", address: "0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6", decimals: 8 },
      quote: { symbol: "USDC.e", address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6 }
    },
    {
      id: "polygon-quickv2-usdt-usdce",
      label: "USDT/USDC.e \xB7 QuickSwap V2 \xB7 Polygon",
      kind: "uniswap-v2",
      chainId: 137,
      blockSeconds: 2,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32",
      router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
      feeBps: 30,
      pair: "0x2cF7252e74036d1Da831d11089D326296e64a728",
      base: { symbol: "USDT", address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6 },
      quote: { symbol: "USDC.e", address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6 }
    },
    {
      id: "polygon-quickv2-dai-usdce",
      label: "DAI/USDC.e \xB7 QuickSwap V2 \xB7 Polygon",
      kind: "uniswap-v2",
      chainId: 137,
      blockSeconds: 2,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0x5757371414417b8C6CAad45bAeF941aBc7d3Ab32",
      router: "0xa5E0829CaCEd8fFDD4De3c43696c57F7D7A678ff",
      feeBps: 30,
      pair: "0xf04adBF75cDFc5eD26eeA4bbbb991DB002036Bdd",
      base: { symbol: "DAI", address: "0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063", decimals: 18 },
      quote: { symbol: "USDC.e", address: "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", decimals: 6 }
    },
    {
      id: "bnb-pancakev2-btcb-wbnb",
      label: "BTCB/WBNB \xB7 PancakeSwap V2 \xB7 BNB Chain",
      kind: "uniswap-v2",
      chainId: 56,
      blockSeconds: 3,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
      router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
      feeBps: 25,
      pair: "0x61EB789d75A95CAa3fF50ed7E47b96c132fEc082",
      base: { symbol: "BTCB", address: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", decimals: 18 },
      quote: { symbol: "WBNB", address: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", decimals: 18 }
    },
    {
      id: "bnb-pancakev2-usdt-usdc",
      label: "USDT/USDC \xB7 PancakeSwap V2 \xB7 BNB Chain",
      kind: "uniswap-v2",
      chainId: 56,
      blockSeconds: 3,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
      router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
      feeBps: 25,
      pair: "0xEc6557348085Aa57C72514D67070dC863C0a5A8c",
      base: { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 },
      quote: { symbol: "USDC", address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18 }
    },
    {
      id: "bnb-pancakev2-btcb-usdt",
      label: "BTCB/USDT \xB7 PancakeSwap V2 \xB7 BNB Chain",
      kind: "uniswap-v2",
      chainId: 56,
      blockSeconds: 3,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73",
      router: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
      feeBps: 25,
      pair: "0x3F803EC2b816Ea7F06EC76aA2B6f2532F9892d62",
      base: { symbol: "BTCB", address: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", decimals: 18 },
      quote: { symbol: "USDT", address: "0x55d398326f99059fF775485246999027B3197955", decimals: 18 }
    },
    {
      id: "avax-joev1-wbtce-wavax",
      label: "WBTC.e/WAVAX \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0xd5a37dC5C9A396A03dd1136Fc76A1a02B1c88Ffa",
      base: { symbol: "WBTC.e", address: "0x50b7545627a5162F82A992c33b87aDc75187B218", decimals: 8 },
      quote: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 }
    },
    {
      id: "avax-joev1-btcb-wavax",
      label: "BTC.b/WAVAX \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x2fD81391E30805Cc7F2Ec827013ce86dc591B806",
      base: { symbol: "BTC.b", address: "0x152b9d0FdC40C096757F570A51E494bd4b943E50", decimals: 8 },
      quote: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 }
    },
    {
      id: "base-sepolia-univ2-weth-usdc",
      label: "WETH/USDC \xB7 Uniswap V2 \xB7 Base Sepolia (test network)",
      kind: "uniswap-v2",
      chainId: 84532,
      blockSeconds: 2,
      rpcs: ["https://base-sepolia-rpc.publicnode.com", "https://sepolia.base.org"],
      factory: "0x7Ae58f10f7849cA6F5fB71b7f45CB416c9204b1e",
      router: "0x1689E7B1F10000AE47eBfE339a4f69dECd19F602",
      feeBps: 30,
      pair: "0x0b9ab53880be6ff805ebf8fbce515e5715cce1be",
      base: { symbol: "WETH", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
      quote: { symbol: "USDC", address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", decimals: 6 }
    },
    {
      id: "gnosis-sushiv2-wxdai-usdc",
      label: "WXDAI/USDC \xB7 SushiSwap V2 \xB7 Gnosis",
      kind: "uniswap-v2",
      chainId: 100,
      blockSeconds: 5,
      rpcs: ["https://rpc.gnosischain.com", "https://gnosis-rpc.publicnode.com"],
      factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
      router: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
      feeBps: 30,
      pair: "0xa227c72a4055a9dc949cae24f54535fe890d3663",
      base: { symbol: "WXDAI", address: "0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d", decimals: 18 },
      quote: { symbol: "USDC", address: "0xDDAfbb505ad214D7b80b1f830fcCc89B60fb7A83", decimals: 6 }
    },
    {
      id: "avax-joev1-joe-wavax",
      label: "JOE/WAVAX \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x454e67025631c065d3cfad6d71e6892f74487a15",
      base: { symbol: "JOE", address: "0x6e84a6216eA6dACC71eE8E6b0a5B7322EEbC0fDd", decimals: 18 },
      quote: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      middle: false
    },
    {
      id: "avax-joev1-joe-usdc",
      label: "JOE/USDC \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x3bc40d4307cd946157447cd55d70ee7495ba6140",
      base: { symbol: "JOE", address: "0x6e84a6216eA6dACC71eE8E6b0a5B7322EEbC0fDd", decimals: 18 },
      quote: { symbol: "USDC", address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", decimals: 6 },
      middle: false
    },
    {
      id: "avax-joev1-joe-usdce",
      label: "JOE/USDC.e \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x67926d973cd8ee876ad210faaf7dffa99e414acf",
      base: { symbol: "JOE", address: "0x6e84a6216eA6dACC71eE8E6b0a5B7322EEbC0fDd", decimals: 18 },
      quote: { symbol: "USDC.e", address: "0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664", decimals: 6 },
      middle: false
    },
    {
      id: "avax-joev1-joe-usdte",
      label: "JOE/USDT.e \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x1643de2efb8e35374d796297a9f95f64c082a8ce",
      base: { symbol: "JOE", address: "0x6e84a6216eA6dACC71eE8E6b0a5B7322EEbC0fDd", decimals: 18 },
      quote: { symbol: "USDT.e", address: "0xc7198437980c041c805A1EDcbA50c1Ce5db95118", decimals: 6 },
      middle: false
    },
    {
      id: "avax-joev1-wavax-usdce",
      label: "WAVAX/USDC.e \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0xa389f9430876455c36478deea9769b7ca4e3ddb1",
      base: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      quote: { symbol: "USDC.e", address: "0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664", decimals: 6 },
      middle: false
    },
    {
      id: "avax-joev1-usdce-usdc",
      label: "USDC.e/USDC \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x2a8a315e82f85d1f0658c5d66a452bbdd9356783",
      base: { symbol: "USDC.e", address: "0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664", decimals: 6 },
      quote: { symbol: "USDC", address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", decimals: 6 },
      middle: false
    },
    {
      id: "avax-joev1-wavax-usdte",
      label: "WAVAX/USDT.e \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0xed8cbd9f0ce3c6986b22002f03c6475ceb7a6256",
      base: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      quote: { symbol: "USDT.e", address: "0xc7198437980c041c805A1EDcbA50c1Ce5db95118", decimals: 6 },
      middle: false
    },
    {
      id: "avax-joev1-gmx-wavax",
      label: "GMX/WAVAX \xB7 Trader Joe V1 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x9Ad6C38BE94206cA50bb0d90783181662f0Cfa10",
      router: "0x60aE616a2155Ee3d9A68541Ba4544862310933d4",
      feeBps: 30,
      pair: "0x0c91a070f862666bbcce281346be45766d874d98",
      base: { symbol: "GMX", address: "0x62edc0692BD897D2295872a9FFCac5425011c661", decimals: 18 },
      quote: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      middle: false
    },
    {
      id: "avax-pangolin-gmx-wavax",
      label: "GMX/WAVAX \xB7 Pangolin V2 \xB7 Avalanche",
      kind: "uniswap-v2",
      chainId: 43114,
      blockSeconds: 2,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0xefa94DE7a4656D787667C749f7E1223D71E9FD88",
      router: "0xE54Ca86531e17Ef3616d22Ca28b0D458b6C89106",
      feeBps: 30,
      pair: "0x2ed92ba5e289f66a425460d8ba41fd835a575fb9",
      base: { symbol: "GMX", address: "0x62edc0692BD897D2295872a9FFCac5425011c661", decimals: 18 },
      quote: { symbol: "WAVAX", address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", decimals: 18 },
      middle: false
    }
  ]
};

// ../engine/shared-reads.ts
function sharedReads(readers, headKeepMs = Infinity) {
  const memo = (cache2, key, read) => {
    let p = cache2.get(key);
    if (!p) {
      p = read();
      cache2.set(key, p);
      p.catch(() => {
        if (cache2.get(key) === p) cache2.delete(key);
      });
    }
    return p;
  };
  const ids = /* @__PURE__ */ new Map(), calls = /* @__PURE__ */ new Map();
  const heads = /* @__PURE__ */ new Map();
  return {
    chainId: (rpcs) => memo(ids, String(rpcs), () => readers.chainId(rpcs)),
    head: (rpcs) => {
      const key = String(rpcs), now = Date.now(), kept = heads.get(key);
      if (kept && now - kept.at < headKeepMs) return kept.p;
      const entry2 = { p: readers.head(rpcs), at: now };
      heads.set(key, entry2);
      entry2.p.catch(() => {
        if (heads.get(key) === entry2) heads.delete(key);
      });
      return entry2.p;
    },
    call: (rpcs, to, data, block) => memo(calls, `${String(rpcs)}|${to.toLowerCase()}|${data}|${block}`, () => readers.call(rpcs, to, data, block))
  };
}
function urgentReaders(readers) {
  return { chainId: (rpcs) => urgentReads(() => readers.chainId(rpcs)), head: (rpcs) => urgentReads(() => readers.head(rpcs)), call: (rpcs, to, data, block) => urgentReads(() => readers.call(rpcs, to, data, block)) };
}

// ../engine/woofi-route.ts
var WOOFI_VENUES_SCHEMA = "realdex.woofi-venues.v1";
var MAX_VENUES = 30;
var ZERO2 = "0x0000000000000000000000000000000000000000";
var ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "pool", "router", "wooracle"];
var address2 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("WOOFI_VENUES_ADDRESS_INVALID");
  }
};
function parseWoofiVenues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "WOOFI_VENUES_INVALID");
  if (list.schema !== WOOFI_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("WOOFI_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS, "WOOFI_VENUES_ENTRY_INVALID");
    if (item.kind !== "woofi") throw new Error("WOOFI_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("WOOFI_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const pool = address2(item.pool), router = address2(item.router), wooracle = address2(item.wooracle);
    if ((/* @__PURE__ */ new Set([pool, router, wooracle])).size !== 3) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "woofi", chainId: item.chainId, rpcs, pool, router, wooracle };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
  return venues2;
}
var POOL = new Interface([
  "function quoteToken() view returns (address)",
  "function wooracle() view returns (address)",
  "function paused() view returns (bool)",
  "function query(address fromToken, address toToken, uint256 fromAmount) view returns (uint256 toAmount)",
  "function tryQuery(address fromToken, address toToken, uint256 fromAmount) view returns (uint256 toAmount)",
  "function tokenInfos(address) view returns (uint192 reserve, uint16 feeRate, uint128 maxGamma, uint128 maxNotionalSwap)"
]);
var ROUTER2 = new Interface([
  "function wooPool() view returns (address)",
  "function quoteToken() view returns (address)",
  "function querySwap(address fromToken, address toToken, uint256 fromAmount) view returns (uint256 toAmount)",
  "function swap(address fromToken, address toToken, uint256 fromAmount, uint256 minToAmount, address to, address rebateTo) payable returns (uint256 realToAmount)"
]);
var ORACLE = new Interface([
  "function state(address base) view returns ((uint128 price, uint64 spread, uint64 coeff, bool woFeasible))",
  "function isWoFeasible(address base) view returns (bool)",
  "function quoteToken() view returns (address)"
]);
var same2 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var word5 = (data) => {
  if (!isWord(data)) throw new Error("WOOFI_IDENTITY_MISMATCH");
  return BigInt(data);
};
var wordAddress4 = (data) => {
  if (!isWord(data)) throw new Error("WOOFI_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var wordBool = (data) => {
  const v = word5(data);
  if (v > 1n) throw new Error("WOOFI_IDENTITY_MISMATCH");
  return v === 1n;
};
var normalize2 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("WOOFI_ADDRESS_INVALID");
  }
};
var newCtx = () => ({ linkage: /* @__PURE__ */ new Map(), tokens: /* @__PURE__ */ new Map() });
async function assertChain(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("WOOFI_CHAIN_MISMATCH");
}
var asRejection = (code) => (reason) => {
  if (reason instanceof Error && (isRpcReadFailure(reason) || reason.message.startsWith("WOOFI_"))) throw reason;
  throw new Error(code);
};
async function assertLinkage(v, readers, block) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const [routerPool, routerQuote, poolQuote, poolOracle, paused, oracleQuote] = await Promise.all([
    call(v.router, ROUTER2.encodeFunctionData("wooPool")),
    call(v.router, ROUTER2.encodeFunctionData("quoteToken")),
    call(v.pool, POOL.encodeFunctionData("quoteToken")),
    call(v.pool, POOL.encodeFunctionData("wooracle")),
    call(v.pool, POOL.encodeFunctionData("paused")),
    call(v.wooracle, ORACLE.encodeFunctionData("quoteToken"))
  ]);
  const quote = wordAddress4(poolQuote);
  if (wordAddress4(routerPool) !== v.pool.toLowerCase() || wordAddress4(routerQuote) !== quote || wordAddress4(poolOracle) !== v.wooracle.toLowerCase() || wordAddress4(oracleQuote) !== quote || quote === ZERO2) throw new Error("WOOFI_IDENTITY_MISMATCH");
  if (wordBool(paused)) throw new Error("WOOFI_POOL_PAUSED");
  return quote;
}
async function readToken(v, token2, quote, readers, block, failure) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const info = await call(v.pool, POOL.encodeFunctionData("tokenInfos", [token2]));
  let reserve, feeRate, maxGamma, maxNotional;
  try {
    [reserve, feeRate, maxGamma, maxNotional] = POOL.decodeFunctionResult("tokenInfos", info);
  } catch {
    throw new Error("WOOFI_IDENTITY_MISMATCH");
  }
  if (reserve <= 0n) throw new Error(failure);
  if (token2 === quote) return { feeRate: Number(feeRate) };
  if (maxGamma <= 0n || maxNotional <= 0n || feeRate > 100000n) throw new Error(failure);
  const [state, feasible] = await Promise.all([call(v.wooracle, ORACLE.encodeFunctionData("state", [token2])), call(v.wooracle, ORACLE.encodeFunctionData("isWoFeasible", [token2]))]);
  let price, woFeasible;
  try {
    const s = ORACLE.decodeFunctionResult("state", state)[0];
    price = BigInt(s.price);
    woFeasible = s.woFeasible === true;
  } catch {
    throw new Error("WOOFI_IDENTITY_MISMATCH");
  }
  if (!woFeasible || !wordBool(feasible) || price <= 0n) throw new Error("WOOFI_ORACLE_STALE");
  return { feeRate: Number(feeRate) };
}
async function proveSwap(v, from, to, amountIn, readers, block, failure, ctx = newCtx()) {
  const lk = `${v.chainId}|${v.pool}|${v.router}|${v.wooracle}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) {
    linked = assertLinkage(v, readers, block);
    ctx.linkage.set(lk, linked);
  }
  const quote = await linked;
  if (from === to) throw new Error("WOOFI_ROUTE_INVALID");
  const reads = [from, to].map((token2) => {
    const key = `${lk}|${token2}`;
    let p = ctx.tokens.get(key);
    if (!p) {
      p = readToken(v, token2, quote, readers, block, failure);
      ctx.tokens.set(key, p);
    }
    return p;
  });
  const [a, b2] = await Promise.all(reads);
  const feeRate = Math.max(a.feeRate, b2.feeRate);
  const call = (target, data) => readers.call(v.rpcs, target, data, block);
  const [q, t, r] = await Promise.all([
    call(v.pool, POOL.encodeFunctionData("query", [from, to, amountIn])).catch(asRejection("WOOFI_QUERY_REJECTED")),
    call(v.pool, POOL.encodeFunctionData("tryQuery", [from, to, amountIn])).catch(asRejection("WOOFI_QUERY_REJECTED")),
    call(v.router, ROUTER2.encodeFunctionData("querySwap", [from, to, amountIn])).catch(asRejection("WOOFI_QUERY_REJECTED"))
  ]);
  const amountOut = word5(q);
  if (word5(t) !== amountOut || word5(r) !== amountOut) throw new Error("WOOFI_IDENTITY_MISMATCH");
  if (amountOut <= 0n) throw new Error(failure);
  return { amountOut, feeRate };
}
async function quoteWoofiVenues(venues2, tokenIn, tokenOut, amountIn, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("WOOFI_AMOUNT_INVALID");
  const a = normalize2(tokenIn), b2 = normalize2(tokenOut);
  if (a === b2 || a === ETH_PLACEHOLDER || b2 === ETH_PLACEHOLDER) throw new Error("WOOFI_ROUTE_INVALID");
  const one = async (v) => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const proof = await proveSwap(v, a, b2, amountIn, readers, block, "WOOFI_POOL_NOT_FOUND");
    return [{ id: `woofi:${v.id}`, venueId: v.id, label: v.label, chainId: v.chainId, path: [a, b2], pools: [v.pool], fees: [proof.feeRate * 10], tokenIn: a, tokenOut: b2, amountIn, amountOut: proof.amountOut, hops: 1, best: false }];
  };
  return (await Promise.all(venues2.map((v) => one(v).catch(() => [])))).flat();
}
function assertExecutionChain2(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function assertCalldata2(plan) {
  const r = plan.route, bad2 = () => new Error("WOOFI_CALLDATA_MISMATCH");
  if (r.path.length !== 2 || !same2(r.path[0], r.tokenIn) || !same2(r.path[1], r.tokenOut) || same2(r.tokenIn, r.tokenOut) || same2(r.tokenIn, ETH_PLACEHOLDER) || same2(r.tokenOut, ETH_PLACEHOLDER)) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  if (!same2(plan.swap.to, r.router) || !same2(plan.swap.to, plan.approval.spender) || !same2(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  const parsed = ROUTER2.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swap") throw bad2();
  const [fromToken, toToken, fromAmount, minToAmount, to, rebateTo] = parsed.args;
  if (!same2(fromToken, r.tokenIn) || !same2(toToken, r.tokenOut) || BigInt(fromAmount) !== r.amountIn || BigInt(minToAmount) !== plan.amountOutMin || !same2(to, r.recipient) || !same2(rebateTo, ZERO2)) throw bad2();
}
async function buildWoofiSwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain2(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("WOOFI_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("WOOFI_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("WOOFI_DEADLINE_INVALID");
  const recipient = normalize2(input.recipient), tokenIn = normalize2(input.tokenIn), tokenOut = normalize2(input.tokenOut);
  const router = venue.router.toLowerCase(), pool = venue.pool.toLowerCase();
  if (recipient === ZERO2 || recipient === router || recipient === pool) throw new Error("WOOFI_ADDRESS_INVALID");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER || tokenOut === ETH_PLACEHOLDER) throw new Error("WOOFI_ROUTE_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap(venue, tokenIn, tokenOut, amountIn, readers, block, "WOOFI_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("WOOFI_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: ROUTER2.encodeFunctionData("swap", [tokenIn, tokenOut, amountIn, amountOutMin, recipient, ZERO2]), value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], pool, router, wooracle: venue.wooracle.toLowerCase(), pools: [pool], path: [tokenIn, tokenOut], tokenIn, tokenOut, amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.woofi-route-quote.v1", base.chainId, router, pool, base.route.wooracle, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata2(plan);
  return plan;
}
async function revalidateWoofiSwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain2(plan.chainId);
  assertCalldata2(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("WOOFI_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, pool: r.pool, router: r.router, wooracle: r.wooracle };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap(ref, r.tokenIn, r.tokenOut, r.amountIn, readers, block, "WOOFI_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("WOOFI_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/dodo-route.ts
var DODO_VENUES_SCHEMA = "realdex.dodo-venues.v1";
var MAX_VENUES2 = 30;
var MAX_FACTORIES = 8;
var MAX_INTERMEDIATES = 4;
var DODO_MAX_POOLS_PER_FACTORY = 8;
var MAX_DIRECT_ROUTES = 3;
var ZERO3 = "0x0000000000000000000000000000000000000000";
var VENUE_KEYS2 = ["id", "label", "kind", "chainId", "rpcs", "proxy", "approve", "approveProxy", "factories"];
var address3 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("DODO_VENUES_ADDRESS_INVALID");
  }
};
function parseDodoVenues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "DODO_VENUES_INVALID");
  if (list.schema !== DODO_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES2) throw new Error("DODO_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS2, "DODO_VENUES_ENTRY_INVALID");
    if (item.kind !== "dodo") throw new Error("DODO_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("DODO_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("DODO_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("DODO_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    if (!Array.isArray(item.factories) || item.factories.length < 1 || item.factories.length > MAX_FACTORIES) throw new Error("DODO_VENUES_ENTRY_INVALID");
    const proxy = address3(item.proxy), approve = address3(item.approve), approveProxy = address3(item.approveProxy);
    const factories = item.factories.map(address3);
    const all = [proxy, approve, approveProxy, ...factories];
    if (new Set(all).size !== all.length) throw new Error("DODO_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "dodo", chainId: item.chainId, rpcs, proxy, approve, approveProxy, factories };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("DODO_VENUES_ENTRY_INVALID");
  return venues2;
}
var PROXY = new Interface([
  "function _DODO_APPROVE_PROXY_() view returns (address)",
  "function dodoSwapV2TokenToToken(address fromToken, address toToken, uint256 fromTokenAmount, uint256 minReturnAmount, address[] dodoPairs, uint256 directions, bool isIncentive, uint256 deadLine) returns (uint256 returnAmount)"
]);
var APPROVE_PROXY = new Interface(["function _DODO_APPROVE_() view returns (address)", "function isAllowedProxy(address) view returns (bool)"]);
var APPROVE = new Interface(["function _DODO_PROXY_() view returns (address)"]);
var FACTORY = new Interface(["function getDODOPool(address,address) view returns (address[])", "function getDODOPoolBidirection(address,address) view returns (address[],address[])"]);
var POOL2 = new Interface([
  "function _BASE_TOKEN_() view returns (address)",
  "function _QUOTE_TOKEN_() view returns (address)",
  "function _LP_FEE_RATE_() view returns (uint256)",
  "function querySellBase(address trader, uint256 payBaseAmount) view returns (uint256 receiveQuoteAmount, uint256 mtFee)",
  "function querySellQuote(address trader, uint256 payQuoteAmount) view returns (uint256 receiveBaseAmount, uint256 mtFee)"
]);
var same3 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord2 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var wordAddress5 = (data) => {
  if (!isWord2(data)) throw new Error("DODO_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var wordBool2 = (data) => {
  if (!isWord2(data) || BigInt(data) > 1n) throw new Error("DODO_IDENTITY_MISMATCH");
  return BigInt(data) === 1n;
};
var normalize3 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("DODO_ADDRESS_INVALID");
  }
};
var addressList = (iface, name, data, index) => {
  try {
    return iface.decodeFunctionResult(name, data)[index].map((a) => a.toLowerCase());
  } catch {
    throw new Error("DODO_IDENTITY_MISMATCH");
  }
};
var newCtx2 = () => ({ pools: /* @__PURE__ */ new Map(), registry: /* @__PURE__ */ new Map(), linkage: /* @__PURE__ */ new Map() });
async function assertChain2(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("DODO_CHAIN_MISMATCH");
}
async function assertLinkage2(v, readers, block) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const [proxyApproveProxy, approveOfProxy, approveProxyOfApprove, allowed] = await Promise.all([
    call(v.proxy, PROXY.encodeFunctionData("_DODO_APPROVE_PROXY_")),
    call(v.approveProxy, APPROVE_PROXY.encodeFunctionData("_DODO_APPROVE_")),
    call(v.approve, APPROVE.encodeFunctionData("_DODO_PROXY_")),
    call(v.approveProxy, APPROVE_PROXY.encodeFunctionData("isAllowedProxy", [v.proxy]))
  ]);
  if (wordAddress5(proxyApproveProxy) !== v.approveProxy.toLowerCase() || wordAddress5(approveOfProxy) !== v.approve.toLowerCase() || wordAddress5(approveProxyOfApprove) !== v.approveProxy.toLowerCase() || !wordBool2(allowed)) throw new Error("DODO_IDENTITY_MISMATCH");
}
async function readPoolTokens(v, pool, readers, block) {
  const [b2, q] = await Promise.all([readers.call(v.rpcs, pool, POOL2.encodeFunctionData("_BASE_TOKEN_"), block), readers.call(v.rpcs, pool, POOL2.encodeFunctionData("_QUOTE_TOKEN_"), block)]);
  const base = wordAddress5(b2), quote = wordAddress5(q);
  if (base === ZERO3 || quote === ZERO3 || base === quote) throw new Error("DODO_IDENTITY_MISMATCH");
  return { base, quote };
}
async function readRegistration(v, pool, base, quote, readers, block) {
  const answers = await Promise.all(v.factories.map(async (factory) => ({ factory, pools: addressList(FACTORY, "getDODOPool", await readers.call(v.rpcs, factory, FACTORY.encodeFunctionData("getDODOPool", [base, quote]), block), 0) })));
  const hit = answers.find((a) => a.pools.includes(pool));
  if (!hit) throw new Error("DODO_POOL_NOT_REGISTERED");
  return { factory: hit.factory };
}
async function proveRoute2(v, legs, amountIn, trader, readers, block, failure, ctx = newCtx2(), expectedPools) {
  const lk = `${v.chainId}|${v.proxy}|${v.approveProxy}|${v.approve}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) {
    linked = assertLinkage2(v, readers, block);
    ctx.linkage.set(lk, linked);
  }
  const reads = legs.map(async (leg) => {
    const pk = `${v.chainId}|${leg.pool}|${block}`;
    let tokens = ctx.pools.get(pk);
    if (!tokens) {
      tokens = readPoolTokens(v, leg.pool, readers, block);
      ctx.pools.set(pk, tokens);
    }
    const { base, quote } = await tokens;
    const sellBase = same3(leg.from, base);
    if (!(sellBase ? same3(leg.to, quote) : same3(leg.from, quote) && same3(leg.to, base))) throw new Error(failure);
    const rk = `${v.chainId}|${leg.pool}|${block}`;
    let reg = ctx.registry.get(rk);
    if (!reg) {
      reg = readRegistration(v, leg.pool, base, quote, readers, block);
      ctx.registry.set(rk, reg);
    }
    const { factory } = await reg;
    return { leg: { pool: leg.pool, from: leg.from, to: leg.to, sellBase }, factory };
  });
  const [, ...proven] = await Promise.all([linked, ...reads]);
  if (expectedPools && (expectedPools.length !== proven.length || proven.some((p, i) => !same3(p.leg.pool, expectedPools[i])))) throw new Error("DODO_IDENTITY_MISMATCH");
  let amount = amountIn;
  const feePips = [];
  try {
    for (const { leg } of proven) {
      const name = leg.sellBase ? "querySellBase" : "querySellQuote";
      const raw = await readers.call(v.rpcs, leg.pool, POOL2.encodeFunctionData(name, [normalize3(trader), amount]), block);
      const decoded = POOL2.decodeFunctionResult(name, raw);
      amount = BigInt(decoded[0]);
      if (amount <= 0n) throw new Error(failure);
      try {
        feePips.push(Math.min(1e6, Number(BigInt(await readers.call(v.rpcs, leg.pool, POOL2.encodeFunctionData("_LP_FEE_RATE_"), block)) / 1000000000000n)));
      } catch {
        feePips.push(0);
      }
    }
  } catch (reason) {
    if (reason instanceof Error && (reason.message === failure || reason.message === "DODO_IDENTITY_MISMATCH" || reason.message === "DODO_POOL_NOT_REGISTERED")) throw reason;
    throw new Error("DODO_IDENTITY_MISMATCH");
  }
  if (amount <= 0n) throw new Error(failure);
  return { legs: proven.map((p) => p.leg), factories: proven.map((p) => p.factory), amountOut: amount, feePips };
}
async function quoteVenue(v, a, b2, amountIn, intermediates, trader, hintPools, readers) {
  await assertChain2(v, readers);
  const block = await readers.head(v.rpcs);
  const ctx = newCtx2();
  const quote = async (leg, amount) => {
    try {
      return await proveRoute2(v, leg, amount, trader, readers, block, "DODO_POOL_NOT_FOUND", ctx);
    } catch {
      return null;
    }
  };
  const poolsOf = async (from, to) => {
    if (hintPools) return [...new Set(hintPools.map((p) => p.toLowerCase()))];
    const lists = await Promise.all(v.factories.map(async (factory) => {
      try {
        const raw = await readers.call(v.rpcs, factory, FACTORY.encodeFunctionData("getDODOPoolBidirection", [from, to]), block);
        return [...addressList(FACTORY, "getDODOPoolBidirection", raw, 0).slice(0, DODO_MAX_POOLS_PER_FACTORY), ...addressList(FACTORY, "getDODOPoolBidirection", raw, 1).slice(0, DODO_MAX_POOLS_PER_FACTORY)];
      } catch {
        return [];
      }
    }));
    return [...new Set(lists.flat())];
  };
  const bestLegs = async (from, to, amount) => {
    const found = (await Promise.all((await poolsOf(from, to)).map(async (pool) => {
      const q = await quote([{ pool, from, to }], amount);
      return q ? { pool, ...q } : null;
    }))).filter((q) => q !== null);
    return found.sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1);
  };
  const out = [];
  const push = (legs, amountOut, feePips) => {
    const path = [legs[0].from, ...legs.map((l) => l.to)];
    out.push({ id: `dodo:${v.id}:${legs.map((l) => l.pool.slice(2, 8)).join(">")}`, venueId: v.id, label: v.label, chainId: v.chainId, legs, path, pools: legs.map((l) => l.pool), fees: feePips, tokenIn: a, tokenOut: b2, amountIn, amountOut, hops: legs.length === 1 ? 1 : 2, best: false });
  };
  const twoHop = async (x) => {
    if (x === a || x === b2) return null;
    const first = (await bestLegs(a, x, amountIn))[0];
    if (!first) return null;
    const second = (await bestLegs(x, b2, first.amountOut))[0];
    if (!second || same3(first.legs[0].pool, second.legs[0].pool)) return null;
    return quote([first.legs[0], second.legs[0]], amountIn);
  };
  const [direct, hops] = await Promise.all([bestLegs(a, b2, amountIn), Promise.all(intermediates.slice(0, MAX_INTERMEDIATES).map(twoHop))]);
  for (const q of direct.slice(0, MAX_DIRECT_ROUTES)) push(q.legs, q.amountOut, q.feePips);
  for (const q of hops) if (q) push(q.legs, q.amountOut, q.feePips);
  return out;
}
async function quoteDodoVenues(search, tokenIn, tokenOut, amountIn, intermediates, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("DODO_AMOUNT_INVALID");
  const a = normalize3(tokenIn), b2 = normalize3(tokenOut), trader = normalize3(search.trader);
  if (a === b2) throw new Error("DODO_ROUTE_INVALID");
  const mids = intermediates.map(normalize3).filter((x) => x !== a && x !== b2);
  const hint = search.pools?.map(normalize3);
  return (await Promise.all(search.venues.map((v) => quoteVenue(v, a, b2, amountIn, mids, trader, hint, readers).catch(() => [])))).flat();
}
function assertExecutionChain3(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
var directionsOf = (legs) => legs.reduce((bits, l, i) => l.sellBase ? bits : bits | 1n << BigInt(i), 0n);
function assertRouteShape(legs, tokenIn, tokenOut) {
  const bad2 = () => new Error("DODO_CALLDATA_MISMATCH");
  if (legs.length < 1 || legs.length > 2) throw bad2();
  const path = [legs[0].from, ...legs.map((l) => l.to)];
  if (new Set(path.map((t) => t.toLowerCase())).size !== path.length) throw bad2();
  legs.forEach((l, i) => {
    if (i > 0 && !same3(l.from, legs[i - 1].to)) throw bad2();
  });
  if (new Set(legs.map((l) => l.pool.toLowerCase())).size !== legs.length) throw bad2();
  if (!same3(path[0], tokenIn) || !same3(path[path.length - 1], tokenOut)) throw bad2();
}
function assertCalldata3(plan) {
  const r = plan.route, bad2 = () => new Error("DODO_CALLDATA_MISMATCH");
  assertRouteShape(r.legs, r.tokenIn, r.tokenOut);
  if (r.pools.length !== r.legs.length || r.pools.some((p, i) => !same3(p, r.legs[i].pool)) || r.path.length !== r.legs.length + 1) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0 || plan.amountOutMin <= 0n) throw bad2();
  if (!same3(plan.swap.to, r.proxy) || !same3(plan.approval.spender, r.approve) || !same3(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  if (!same3(r.recipient, r.trader)) throw bad2();
  const parsed = PROXY.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "dodoSwapV2TokenToToken") throw bad2();
  const [fromToken, toToken, amountIn, minReturn, pairs, directions, incentive, deadline] = parsed.args;
  if (!same3(fromToken, r.tokenIn) || !same3(toToken, r.tokenOut) || BigInt(amountIn) !== r.amountIn || BigInt(minReturn) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline) || incentive !== false || BigInt(directions) !== directionsOf(r.legs) || pairs.length !== r.legs.length || pairs.some((p, i) => !same3(p, r.legs[i].pool))) throw bad2();
}
async function buildDodoSwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain3(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("DODO_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("DODO_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("DODO_DEADLINE_INVALID");
  const recipient = normalize3(input.recipient), trader = normalize3(input.sender);
  if (recipient === ZERO3 || BigInt(recipient) < 3n) throw new Error("DODO_ADDRESS_INVALID");
  if (recipient !== trader) throw new Error("DODO_RECIPIENT_MUST_BE_SENDER");
  if ([venue.proxy, venue.approve, venue.approveProxy, ...venue.factories].some((x) => same3(x, recipient))) throw new Error("DODO_ADDRESS_INVALID");
  const asked = input.legs.map((l) => ({ pool: normalize3(l.pool), from: normalize3(l.from), to: normalize3(l.to) }));
  if (asked.length < 1) throw new Error("DODO_ROUTE_INVALID");
  const shape = asked.map((l) => ({ ...l, sellBase: true }));
  try {
    assertRouteShape(shape, asked[0].from, asked[asked.length - 1].to);
  } catch {
    throw new Error("DODO_ROUTE_INVALID");
  }
  await assertChain2(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveRoute2(venue, asked, amountIn, trader, readers, block, "DODO_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("DODO_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const legs = proof.legs;
  const path = [legs[0].from, ...legs.map((l) => l.to)];
  const proxy = venue.proxy.toLowerCase(), approve = venue.approve.toLowerCase();
  const data = PROXY.encodeFunctionData("dodoSwapV2TokenToToken", [path[0], path[path.length - 1], amountIn, amountOutMin, legs.map((l) => l.pool), directionsOf(legs), false, deadline]);
  const base = {
    chainId: venue.chainId,
    approval: { token: path[0], spender: approve, amount: amountIn },
    swap: { to: proxy, data, value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], proxy, approve, approveProxy: venue.approveProxy.toLowerCase(), factories: venue.factories.map((f) => f.toLowerCase()), pools: legs.map((l) => l.pool), legs, path, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, trader, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.dodo-route-quote.v1", base.chainId, proxy, approve, base.route.approveProxy, legs.map((l) => [l.pool, l.from, l.to, l.sellBase]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata3(plan);
  return plan;
}
async function revalidateDodoSwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain3(plan.chainId);
  assertCalldata3(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("DODO_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, proxy: r.proxy, approve: r.approve, approveProxy: r.approveProxy, factories: r.factories };
  await assertChain2(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveRoute2(ref, r.legs, r.amountIn, r.trader, readers, block, "DODO_IDENTITY_MISMATCH", newCtx2(), r.pools);
  if (proof.legs.some((l, i) => l.sellBase !== r.legs[i].sellBase)) throw new Error("DODO_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("DODO_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/v4-route.ts
var V4_PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
var V4_VENUES_SCHEMA = "realdex.v4-venues.v1";
var MAX_VENUES3 = 30;
var MAX_TIERS = 16;
var MAX_HOOKS = 16;
var MAX_STABLES = 16;
var ZERO4 = "0x0000000000000000000000000000000000000000";
var ETH_PLACEHOLDER2 = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var MAX_POOLS_PER_VENUE = 2;
var MAX_HINTED_KEYS = 8;
var UINT128_MAX = (1n << 128n) - 1n;
var UINT160_MAX = (1n << 160n) - 1n;
var VENUE_KEYS3 = ["id", "label", "kind", "chainId", "rpcs", "poolManager", "stateView", "quoter", "universalRouter", "permit2", "tiers", "stableTiers", "stablecoins", "hookAllowlist"];
var address4 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("V4_VENUES_ADDRESS_INVALID");
  }
};
var normalize4 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("V4_ADDRESS_INVALID");
  }
};
var same4 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var tier = (value) => {
  const bad2 = () => new Error("V4_VENUES_ENTRY_INVALID");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad2();
  const item = value;
  if (Object.keys(item).sort().join() !== "fee,tickSpacing") throw bad2();
  if (!Number.isSafeInteger(item.fee) || item.fee < 0 || item.fee > 1e6) throw bad2();
  if (!Number.isSafeInteger(item.tickSpacing) || item.tickSpacing < 1 || item.tickSpacing > 32767) throw bad2();
  return { fee: item.fee, tickSpacing: item.tickSpacing };
};
function parseV4Venues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "V4_VENUES_INVALID");
  if (list.schema !== V4_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES3) throw new Error("V4_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS3, "V4_VENUES_ENTRY_INVALID");
    if (item.kind !== "uniswap-v4") throw new Error("V4_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("V4_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("V4_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("V4_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const poolManager = address4(item.poolManager), stateView = address4(item.stateView), quoter = address4(item.quoter), universalRouter = address4(item.universalRouter), permit2 = address4(item.permit2);
    if ((/* @__PURE__ */ new Set([poolManager, stateView, quoter, universalRouter])).size !== 4) throw new Error("V4_VENUES_ENTRY_INVALID");
    if (permit2 !== V4_PERMIT2) throw new Error("V4_VENUES_PERMIT2_UNSUPPORTED");
    if (!Array.isArray(item.tiers) || item.tiers.length < 1 || item.tiers.length > MAX_TIERS || !Array.isArray(item.stableTiers) || item.stableTiers.length > MAX_TIERS) throw new Error("V4_VENUES_ENTRY_INVALID");
    const tiers = item.tiers.map(tier), stableTiers = item.stableTiers.map(tier);
    if (!Array.isArray(item.stablecoins) || item.stablecoins.length > MAX_STABLES || !Array.isArray(item.hookAllowlist) || item.hookAllowlist.length > MAX_HOOKS) throw new Error("V4_VENUES_ENTRY_INVALID");
    const stablecoins = item.stablecoins.map(address4), hookAllowlist = item.hookAllowlist.map(address4);
    if (hookAllowlist.includes(ZERO4)) throw new Error("V4_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "uniswap-v4", chainId: item.chainId, rpcs, poolManager, stateView, quoter, universalRouter, permit2, tiers, stableTiers, stablecoins, hookAllowlist };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("V4_VENUES_ENTRY_INVALID");
  return venues2;
}
var coder = AbiCoder.defaultAbiCoder();
function v4PoolKey(a, b2, fee, tickSpacing, hooks = ZERO4) {
  const x = normalize4(a), y = normalize4(b2), h = normalize4(hooks);
  if (x === y) throw new Error("V4_ROUTE_INVALID");
  const [currency0, currency1] = BigInt(x) < BigInt(y) ? [x, y] : [y, x];
  return { currency0, currency1, fee, tickSpacing, hooks: h };
}
function v4PoolId(key) {
  return keccak256(coder.encode(["address", "address", "uint24", "int24", "address"], [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
}
var v4HookAllowed = (venue, hooks) => same4(hooks, ZERO4) || venue.hookAllowlist.some((h) => same4(h, hooks));
function assertV4KeyAcceptable(venue, key) {
  const c0 = normalize4(key.currency0), c1 = normalize4(key.currency1);
  if (c0 === ZERO4 || c1 === ZERO4 || c0 === ETH_PLACEHOLDER2 || c1 === ETH_PLACEHOLDER2) throw new Error("V4_NATIVE_POOL_SKIPPED");
  if (BigInt(c0) >= BigInt(c1)) throw new Error("V4_ROUTE_INVALID");
  if (!Number.isSafeInteger(key.fee) || key.fee < 0 || key.fee > 1e6 || !Number.isSafeInteger(key.tickSpacing) || key.tickSpacing < 1 || key.tickSpacing > 32767) throw new Error("V4_ROUTE_INVALID");
  if (!v4HookAllowed(venue, normalize4(key.hooks))) throw new Error("V4_HOOK_NOT_ALLOWED");
}
var POOL_KEY = "tuple(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)";
var STATE_VIEW = new Interface([
  "function poolManager() view returns (address)",
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)"
]);
var QUOTER = new Interface([
  "function poolManager() view returns (address)",
  `function quoteExactInputSingle(tuple(${POOL_KEY} poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)`
]);
var ROUTER3 = new Interface([
  "function poolManager() view returns (address)",
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"
]);
var PERMIT2 = new Interface([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)"
]);
var ERC202 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
var V4_SWAP_COMMAND = "0x10";
var ACTION_SWAP_EXACT_IN_SINGLE = 6;
var ACTION_SETTLE_ALL = 12;
var ACTION_TAKE = 14;
var ACTIONS = "0x" + [ACTION_SWAP_EXACT_IN_SINGLE, ACTION_SETTLE_ALL, ACTION_TAKE].map((n2) => n2.toString(16).padStart(2, "0")).join("");
var SWAP_PARAMS = `tuple(${POOL_KEY} poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)`;
var isWord3 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var wordAddress6 = (data) => {
  if (!isWord3(data)) throw new Error("V4_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var newCtx3 = () => ({ identity: /* @__PURE__ */ new Map() });
async function assertChain3(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("V4_CHAIN_MISMATCH");
}
var asRejection2 = (code) => (reason) => {
  if (reason instanceof Error && (isRpcReadFailure(reason) || reason.message.startsWith("V4_"))) throw reason;
  throw new Error(code);
};
async function assertIdentity(v, readers, block) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const [q, s, r] = await Promise.all([call(v.quoter, QUOTER.encodeFunctionData("poolManager")), call(v.stateView, STATE_VIEW.encodeFunctionData("poolManager")), call(v.universalRouter, ROUTER3.encodeFunctionData("poolManager"))]);
  const pm = v.poolManager.toLowerCase();
  if (wordAddress6(q) !== pm || wordAddress6(s) !== pm || wordAddress6(r) !== pm) throw new Error("V4_IDENTITY_MISMATCH");
}
async function assertPoolLive(v, id2, readers, block, failure) {
  const call = (data) => readers.call(v.rpcs, v.stateView, data, block);
  const liquidity = await call(STATE_VIEW.encodeFunctionData("getLiquidity", [id2])).catch(asRejection2(failure));
  if (!isWord3(liquidity)) throw new Error("V4_IDENTITY_MISMATCH");
  if (BigInt(liquidity) <= 0n) throw new Error(failure);
  const slot0 = await call(STATE_VIEW.encodeFunctionData("getSlot0", [id2])).catch(asRejection2(failure));
  let sqrtPrice;
  try {
    sqrtPrice = BigInt(STATE_VIEW.decodeFunctionResult("getSlot0", slot0)[0]);
  } catch {
    throw new Error("V4_IDENTITY_MISMATCH");
  }
  if (sqrtPrice <= 0n) throw new Error(failure);
}
async function proveSwap2(v, key, hookAllowlist, tokenIn, amountIn, readers, block, failure, ctx = newCtx3()) {
  assertV4KeyAcceptable({ hookAllowlist }, key);
  if (!same4(tokenIn, key.currency0) && !same4(tokenIn, key.currency1)) throw new Error("V4_ROUTE_INVALID");
  if (amountIn > UINT128_MAX) throw new Error("V4_AMOUNT_INVALID");
  const lk = `${v.chainId}|${v.poolManager}|${v.quoter}|${v.stateView}|${v.universalRouter}|${block}`;
  let identity2 = ctx.identity.get(lk);
  if (!identity2) {
    identity2 = assertIdentity(v, readers, block);
    ctx.identity.set(lk, identity2);
  }
  await identity2;
  await assertPoolLive(v, v4PoolId(key), readers, block, failure);
  const zeroForOne = same4(tokenIn, key.currency0);
  const raw = await readers.call(v.rpcs, v.quoter, QUOTER.encodeFunctionData("quoteExactInputSingle", [{ poolKey: key, zeroForOne, exactAmount: amountIn, hookData: "0x" }]), block).catch(asRejection2("V4_QUOTE_REJECTED"));
  if (typeof raw !== "string" || !/^0x[0-9a-f]{128}$/i.test(raw)) throw new Error("V4_QUOTE_REJECTED");
  const amountOut = BigInt("0x" + raw.slice(2, 66));
  if (amountOut <= 0n) throw new Error(failure);
  return { amountOut };
}
async function quoteV4Pool(v, key, tokenIn, amount, readers) {
  await assertChain3(v, readers);
  return proveSwap2(v, key, v.hookAllowlist, normalize4(tokenIn), amount, readers, await readers.head(v.rpcs), "V4_POOL_NOT_FOUND");
}
function candidateKeys(venue, a, b2, named = []) {
  const stable = venue.stablecoins.includes(a) && venue.stablecoins.includes(b2);
  const tiers = [...venue.tiers, ...stable ? venue.stableTiers : []];
  const out = /* @__PURE__ */ new Map();
  for (const t of tiers) {
    const key = v4PoolKey(a, b2, t.fee, t.tickSpacing);
    out.set(v4PoolId(key), key);
  }
  let extra = 0;
  for (const key of named) {
    if (extra >= MAX_HINTED_KEYS) break;
    try {
      if (!(same4(key.currency0, a) && same4(key.currency1, b2) || same4(key.currency0, b2) && same4(key.currency1, a))) continue;
      assertV4KeyAcceptable(venue, key);
      const id2 = v4PoolId(key);
      if (!out.has(id2)) {
        out.set(id2, { ...key, currency0: normalize4(key.currency0), currency1: normalize4(key.currency1), hooks: normalize4(key.hooks) });
        extra++;
      }
    } catch {
    }
  }
  return [...out.values()];
}
async function quoteV4Venues(venues2, tokenIn, tokenOut, amountIn, readers, named = []) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V4_AMOUNT_INVALID");
  const a = normalize4(tokenIn), b2 = normalize4(tokenOut);
  if (a === b2 || a === ETH_PLACEHOLDER2 || b2 === ETH_PLACEHOLDER2 || a === ZERO4 || b2 === ZERO4) throw new Error("V4_ROUTE_INVALID");
  const one = async (v) => {
    await assertChain3(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx3();
    const quotes = (await Promise.all(candidateKeys(v, a, b2, named).map(async (key) => {
      try {
        const proof = await proveSwap2(v, key, v.hookAllowlist, a, amountIn, readers, block, "V4_POOL_NOT_FOUND", ctx);
        const id2 = v4PoolId(key);
        return { id: `v4:${v.id}:${id2.slice(2, 10)}`, venueId: v.id, label: v.label, chainId: v.chainId, path: [a, b2], pools: [id2], poolId: id2, key, fees: [key.fee], tokenIn: a, tokenOut: b2, amountIn, amountOut: proof.amountOut, hops: 1, best: false };
      } catch {
        return null;
      }
    }))).filter((q) => q !== null);
    quotes.sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1);
    return quotes.slice(0, MAX_POOLS_PER_VENUE);
  };
  return (await Promise.all(venues2.map((v) => one(v).catch(() => [])))).flat();
}
function assertExecutionChain4(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function encodeSwap(key, zeroForOne, tokenIn, tokenOut, amountIn, amountOutMin, recipient, deadline) {
  const swap = coder.encode([SWAP_PARAMS], [{ poolKey: key, zeroForOne, amountIn, amountOutMinimum: amountOutMin, hookData: "0x" }]);
  const settle = coder.encode(["address", "uint256"], [tokenIn, amountIn]);
  const take = coder.encode(["address", "address", "uint256"], [tokenOut, recipient, 0n]);
  const input = coder.encode(["bytes", "bytes[]"], [ACTIONS, [swap, settle, take]]);
  return ROUTER3.encodeFunctionData("execute", [V4_SWAP_COMMAND, [input], deadline]);
}
function assertCalldata4(plan) {
  const r = plan.route, bad2 = () => new Error("V4_CALLDATA_MISMATCH");
  const key = r.key;
  if (r.path.length !== 2 || !same4(r.path[0], r.tokenIn) || !same4(r.path[1], r.tokenOut) || same4(r.tokenIn, r.tokenOut)) throw bad2();
  assertV4KeyAcceptable({ hookAllowlist: r.hookAllowlist }, key);
  const zeroForOne = same4(r.tokenIn, key.currency0);
  if (!(zeroForOne ? same4(r.tokenOut, key.currency1) : same4(r.tokenIn, key.currency1) && same4(r.tokenOut, key.currency0))) throw bad2();
  if (v4PoolId(key) !== r.poolId || r.pools.length !== 1 || r.pools[0] !== r.poolId) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0 || r.amountIn <= 0n || r.amountIn > UINT128_MAX || r.amountIn > UINT160_MAX) throw bad2();
  if (!same4(r.permit2, V4_PERMIT2)) throw bad2();
  if (!same4(plan.approval.token, r.tokenIn) || !same4(plan.approval.spender, V4_PERMIT2) || plan.approval.amount !== r.amountIn) throw bad2();
  const p = plan.permit;
  if (!same4(p.to, V4_PERMIT2) || p.value !== 0n || !same4(p.token, r.tokenIn) || !same4(p.spender, r.universalRouter) || p.amount !== r.amountIn || p.expiration !== plan.deadline) throw bad2();
  const approve = PERMIT2.parseTransaction({ data: p.data, value: 0n });
  if (!approve || approve.name !== "approve" || !same4(approve.args[0], r.tokenIn) || !same4(approve.args[1], r.universalRouter) || BigInt(approve.args[2]) !== r.amountIn || Number(approve.args[3]) !== plan.deadline) throw bad2();
  if (!same4(plan.swap.to, r.universalRouter) || plan.swap.value !== 0n) throw bad2();
  const exec = ROUTER3.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!exec || exec.name !== "execute" || exec.args[0] !== V4_SWAP_COMMAND || exec.args[1].length !== 1 || Number(exec.args[2]) !== plan.deadline) throw bad2();
  let actions, params;
  try {
    [actions, params] = coder.decode(["bytes", "bytes[]"], exec.args[1][0]);
  } catch {
    throw bad2();
  }
  if (actions !== ACTIONS || params.length !== 3) throw bad2();
  let swap;
  try {
    swap = coder.decode([SWAP_PARAMS], params[0])[0];
  } catch {
    throw bad2();
  }
  const k = swap.poolKey;
  if (!same4(k.currency0, key.currency0) || !same4(k.currency1, key.currency1) || Number(k.fee) !== key.fee || Number(k.tickSpacing) !== key.tickSpacing || !same4(k.hooks, key.hooks)) throw bad2();
  if (swap.zeroForOne !== zeroForOne || BigInt(swap.amountIn) !== r.amountIn || BigInt(swap.amountOutMinimum) !== plan.amountOutMin || swap.hookData !== "0x") throw bad2();
  const [settleToken, settleMax] = coder.decode(["address", "uint256"], params[1]);
  if (!same4(settleToken, r.tokenIn) || BigInt(settleMax) !== r.amountIn) throw bad2();
  const [takeToken, takeTo, takeAmount] = coder.decode(["address", "address", "uint256"], params[2]);
  if (!same4(takeToken, r.tokenOut) || !same4(takeTo, r.recipient) || BigInt(takeAmount) !== 0n) throw bad2();
}
async function buildV4SwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain4(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n || amountIn > UINT128_MAX) throw new Error("V4_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V4_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V4_DEADLINE_INVALID");
  const recipient = normalize4(input.recipient), tokenIn = normalize4(input.tokenIn), tokenOut = normalize4(input.tokenOut);
  const router = venue.universalRouter.toLowerCase(), manager = venue.poolManager.toLowerCase();
  if (recipient === ZERO4 || recipient === router || recipient === manager || recipient === V4_PERMIT2) throw new Error("V4_ADDRESS_INVALID");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER2 || tokenOut === ETH_PLACEHOLDER2 || tokenIn === ZERO4 || tokenOut === ZERO4) throw new Error("V4_ROUTE_INVALID");
  const key = v4PoolKey(input.key.currency0, input.key.currency1, input.key.fee, input.key.tickSpacing, input.key.hooks);
  assertV4KeyAcceptable(venue, key);
  await assertChain3(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap2(venue, key, venue.hookAllowlist, tokenIn, amountIn, readers, block, "V4_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n || amountOutMin > UINT128_MAX) throw new Error("V4_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const poolId = v4PoolId(key);
  const zeroForOne = tokenIn === key.currency0;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: V4_PERMIT2, amount: amountIn },
    permit: { to: V4_PERMIT2, data: PERMIT2.encodeFunctionData("approve", [tokenIn, router, amountIn, deadline]), value: 0n, token: tokenIn, spender: router, amount: amountIn, expiration: deadline },
    swap: { to: router, data: encodeSwap(key, zeroForOne, tokenIn, tokenOut, amountIn, amountOutMin, recipient, deadline), value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], poolManager: manager, stateView: venue.stateView.toLowerCase(), quoter: venue.quoter.toLowerCase(), universalRouter: router, permit2: V4_PERMIT2, hookAllowlist: [...venue.hookAllowlist], key, poolId, pools: [poolId], path: [tokenIn, tokenOut], tokenIn, tokenOut, amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v4-route-quote.v1", base.chainId, manager, router, poolId, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata4(plan);
  return plan;
}
async function revalidateV4SwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain4(plan.chainId);
  assertCalldata4(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("V4_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, poolManager: r.poolManager, stateView: r.stateView, quoter: r.quoter, universalRouter: r.universalRouter };
  await assertChain3(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap2(ref, r.key, r.hookAllowlist, r.tokenIn, r.amountIn, readers, block, "V4_POOL_NOT_FOUND");
  if (proof.amountOut < plan.amountOutMin) throw new Error("V4_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
var v4PermitApproveData = (token2, spender, amount, expiration) => PERMIT2.encodeFunctionData("approve", [token2, spender, amount, expiration]);
var v4ApprovalData = (spender, amount) => ERC202.encodeFunctionData("approve", [spender, amount]);
var v4PermitAllowanceCall = (user, token2, spender) => PERMIT2.encodeFunctionData("allowance", [user, token2, spender]);
function decodeV4PermitAllowance(raw) {
  if (typeof raw !== "string" || !/^0x[0-9a-f]{192}$/i.test(raw)) throw new Error("V4_ALLOWANCE_UNREADABLE");
  return { amount: BigInt("0x" + raw.slice(2, 66)), expiration: Number(BigInt("0x" + raw.slice(66, 130))) };
}

// ../engine/lb-route.ts
var LB_VENUES_SCHEMA = "realdex.lb-venues.v1";
var MAX_VENUES4 = 30;
var MAX_INTERMEDIATES2 = 4;
var MAX_PAIRS_PER_HOP = 12;
var ZERO5 = "0x0000000000000000000000000000000000000000";
var ETH_PLACEHOLDER3 = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var UINT128_MAX2 = (1n << 128n) - 1n;
var VENUE_KEYS4 = ["id", "label", "kind", "chainId", "rpcs", "router", "factory", "factoryV21"];
var LB_VERSION_V21 = 2;
var LB_VERSION_V22 = 3;
var address5 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("LB_VENUES_ADDRESS_INVALID");
  }
};
function parseLbVenues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "LB_VENUES_INVALID");
  if (list.schema !== LB_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES4) throw new Error("LB_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS4, "LB_VENUES_ENTRY_INVALID");
    if (item.kind !== "lfj-lb") throw new Error("LB_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("LB_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("LB_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("LB_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const router = address5(item.router), factory = item.factory === null ? null : address5(item.factory), factoryV21 = address5(item.factoryV21);
    if (new Set([router, factory, factoryV21].filter((a) => a !== null)).size !== (factory === null ? 2 : 3)) throw new Error("LB_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "lfj-lb", chainId: item.chainId, rpcs, router, factory, factoryV21 };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("LB_VENUES_ENTRY_INVALID");
  return venues2;
}
var FACTORY2 = new Interface([
  "function getAllLBPairs(address tokenX, address tokenY) view returns ((uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting)[] lbPairsAvailable)",
  "function getLBPairInformation(address tokenA, address tokenB, uint256 binStep) view returns ((uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting) lbPairInformation)"
]);
var PAIR = new Interface([
  "function getTokenX() view returns (address)",
  "function getTokenY() view returns (address)",
  "function getBinStep() view returns (uint16)",
  "function getFactory() view returns (address)",
  "function getSwapOut(uint128 amountIn, bool swapForY) view returns (uint128 amountInLeft, uint128 amountOut, uint128 fee)"
]);
var ROUTER4 = new Interface([
  "function getFactory() view returns (address)",
  "function getFactoryV2_1() view returns (address)",
  "function getSwapOut(address lbPair, uint128 amountIn, bool swapForY) view returns (uint128 amountInLeft, uint128 amountOut, uint128 fee)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) returns (uint256 amountOut)"
]);
var same5 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord4 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var wordAddress7 = (data) => {
  if (!isWord4(data)) throw new Error("LB_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var normalize5 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("LB_ADDRESS_INVALID");
  }
};
var identity = (decode) => {
  try {
    return decode();
  } catch {
    throw new Error("LB_IDENTITY_MISMATCH");
  }
};
var newCtx4 = () => ({ linkage: /* @__PURE__ */ new Map(), swaps: /* @__PURE__ */ new Map(), sides: /* @__PURE__ */ new Map() });
var factoryOf = (v, version2) => {
  if (version2 === LB_VERSION_V22) {
    if (v.factory === null) throw new Error("LB_IDENTITY_MISMATCH");
    return v.factory;
  }
  return v.factoryV21;
};
async function assertChain4(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("LB_CHAIN_MISMATCH");
}
async function assertLinkage3(v, readers, block, ctx) {
  const key = `${v.chainId}|${v.router}|${v.factory}|${v.factoryV21}|${block}`;
  let linked = ctx.linkage.get(key);
  if (!linked) {
    linked = (async () => {
      if (v.factory === null) {
        if (wordAddress7(await readers.call(v.rpcs, v.router, ROUTER4.encodeFunctionData("getFactory"), block)) !== v.factoryV21.toLowerCase()) throw new Error("LB_IDENTITY_MISMATCH");
        return;
      }
      const [f22, f21] = await Promise.all([readers.call(v.rpcs, v.router, ROUTER4.encodeFunctionData("getFactory"), block), readers.call(v.rpcs, v.router, ROUTER4.encodeFunctionData("getFactoryV2_1"), block)]);
      if (wordAddress7(f22) !== v.factory.toLowerCase() || wordAddress7(f21) !== v.factoryV21.toLowerCase()) throw new Error("LB_IDENTITY_MISMATCH");
    })();
    ctx.linkage.set(key, linked);
    linked.catch(() => ctx.linkage.delete(key));
  }
  return linked;
}
async function listPairs(v, from, to, readers, block) {
  const out = [];
  const reads = await Promise.all((v.factory === null ? [LB_VERSION_V21] : [LB_VERSION_V22, LB_VERSION_V21]).map(async (version2) => {
    try {
      const raw = await readers.call(v.rpcs, factoryOf(v, version2), FACTORY2.encodeFunctionData("getAllLBPairs", [from, to]), block);
      return { version: version2, entries: identity(() => FACTORY2.decodeFunctionResult("getAllLBPairs", raw)[0]) };
    } catch {
      return { version: version2, entries: [] };
    }
  }));
  for (const { version: version2, entries } of reads) for (const e of entries) {
    if (e.ignoredForRouting) continue;
    const pair = e.LBPair.toLowerCase();
    if (pair === ZERO5 || !Number.isSafeInteger(Number(e.binStep)) || Number(e.binStep) <= 0) continue;
    out.push({ binStep: Number(e.binStep), version: version2, pair });
  }
  return out.slice(0, MAX_PAIRS_PER_HOP);
}
async function proveLeg(v, leg, readers, block, failure) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const factory = factoryOf(v, leg.version);
  const infoRaw = await call(factory, FACTORY2.encodeFunctionData("getLBPairInformation", [leg.from, leg.to, leg.binStep])).catch((reason) => {
    if (reason instanceof Error && isRpcReadFailure(reason)) throw reason;
    throw new Error(failure);
  });
  const info = identity(() => FACTORY2.decodeFunctionResult("getLBPairInformation", infoRaw)[0]);
  const listed = info.LBPair.toLowerCase();
  if (listed === ZERO5) throw new Error(failure);
  if (listed !== leg.pair.toLowerCase() || Number(info.binStep) !== leg.binStep || info.ignoredForRouting) throw new Error("LB_IDENTITY_MISMATCH");
  const [x, y, step, pairFactory] = await Promise.all([PAIR.encodeFunctionData("getTokenX"), PAIR.encodeFunctionData("getTokenY"), PAIR.encodeFunctionData("getBinStep"), PAIR.encodeFunctionData("getFactory")].map((data) => call(listed, data)));
  const tokenX = wordAddress7(x), tokenY = wordAddress7(y);
  if (!isWord4(step) || Number(BigInt(step)) !== leg.binStep || wordAddress7(pairFactory) !== factory.toLowerCase()) throw new Error("LB_IDENTITY_MISMATCH");
  if (!(tokenX === leg.from.toLowerCase() && tokenY === leg.to.toLowerCase() || tokenX === leg.to.toLowerCase() && tokenY === leg.from.toLowerCase())) throw new Error("LB_IDENTITY_MISMATCH");
  return { swapForY: tokenX === leg.from.toLowerCase() };
}
function readSwap(v, pair, amountIn, swapForY, readers, block, failure, ctx, crossCheck = true) {
  const key = `${v.chainId}|${pair}|${amountIn}|${swapForY}|${crossCheck ? "x" : "p"}|${block}`;
  let p = ctx.swaps.get(key);
  if (!p) {
    p = (async () => {
      if (amountIn <= 0n || amountIn > UINT128_MAX2) throw new Error(failure);
      const [fromPair, fromRouter] = await Promise.all([
        readers.call(v.rpcs, pair, PAIR.encodeFunctionData("getSwapOut", [amountIn, swapForY]), block),
        crossCheck ? readers.call(v.rpcs, v.router, ROUTER4.encodeFunctionData("getSwapOut", [pair, amountIn, swapForY]), block) : Promise.resolve(null)
      ]).catch((reason) => {
        if (reason instanceof Error && isRpcReadFailure(reason)) throw reason;
        throw new Error(failure);
      });
      const [leftA, outA, feeA] = identity(() => PAIR.decodeFunctionResult("getSwapOut", fromPair));
      if (fromRouter !== null) {
        const [leftB, outB, feeB] = identity(() => ROUTER4.decodeFunctionResult("getSwapOut", fromRouter));
        if (leftA !== leftB || outA !== outB || feeA !== feeB) throw new Error("LB_IDENTITY_MISMATCH");
      }
      if (leftA !== 0n || outA <= 0n) throw new Error(failure);
      return { amountOut: outA, feePips: Number(feeA * 1000000n / amountIn) };
    })();
    ctx.swaps.set(key, p);
  }
  return p;
}
async function provePath(v, legs, amountIn, readers, block, failure, ctx = newCtx4()) {
  await assertLinkage3(v, readers, block, ctx);
  const directions = await Promise.all(legs.map((leg) => proveLeg(v, leg, readers, block, failure)));
  let amount = amountIn;
  const feePips = [];
  for (let i = 0; i < legs.length; i++) {
    const swap = await readSwap(v, legs[i].pair, amount, directions[i].swapForY, readers, block, failure, ctx);
    amount = swap.amountOut;
    feePips.push(swap.feePips);
  }
  return { amountOut: amount, feePips };
}
async function quoteLbRoute(v, legs, amount, readers) {
  await assertChain4(v, readers);
  return provePath(v, legs, amount, readers, await readers.head(v.rpcs), "LB_POOL_NOT_FOUND");
}
var tagOf = (legs) => legs.map((l) => `${l.binStep}v${l.version === LB_VERSION_V22 ? 22 : 21}`).join("-");
async function quoteLbVenues(venues2, tokenIn, tokenOut, amountIn, intermediates, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("LB_AMOUNT_INVALID");
  const a = normalize5(tokenIn), b2 = normalize5(tokenOut);
  if (a === b2 || a === ETH_PLACEHOLDER3 || b2 === ETH_PLACEHOLDER3) throw new Error("LB_ROUTE_INVALID");
  const one = async (v) => {
    await assertChain4(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx4();
    await assertLinkage3(v, readers, block, ctx);
    const tokenXOf = async (pair) => {
      let p = ctx.sides.get(pair);
      if (!p) {
        p = readers.call(v.rpcs, pair, PAIR.encodeFunctionData("getTokenX"), block).then(wordAddress7);
        ctx.sides.set(pair, p);
      }
      return p;
    };
    const bestLeg = async (from, to, amount) => {
      const pairs = await listPairs(v, from, to, readers, block);
      const tries = await Promise.all(pairs.map(async (p) => {
        const leg = { from, to, binStep: p.binStep, version: p.version, pair: p.pair };
        try {
          const swapForY = await tokenXOf(p.pair) === from;
          const swap = await readSwap(v, p.pair, amount, swapForY, readers, block, "LB_POOL_NOT_FOUND", ctx, false);
          return { leg, amountOut: swap.amountOut, feePips: swap.feePips };
        } catch {
          return null;
        }
      }));
      return tries.filter((t) => t !== null).sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1)[0] ?? null;
    };
    const route = (legs, amountOut, feePips) => {
      const path = [legs[0].from, ...legs.map((l) => l.to)];
      return { id: `lb:${v.id}:${tagOf(legs)}${legs.length === 2 ? "@" + path[1].slice(2, 8) : ""}`, venueId: v.id, label: v.label, chainId: v.chainId, legs, path, pools: legs.map((l) => l.pair), fees: feePips, tokenIn: a, tokenOut: b2, amountIn, amountOut, hops: legs.length === 1 ? 1 : 2, best: false };
    };
    const twoHop = async (x) => {
      if (x === a || x === b2) return null;
      const first = await bestLeg(a, x, amountIn);
      if (!first) return null;
      const second = await bestLeg(x, b2, first.amountOut);
      if (!second) return null;
      return route([first.leg, second.leg], second.amountOut, [first.feePips, second.feePips]);
    };
    const [direct, hops] = await Promise.all([
      bestLeg(a, b2, amountIn),
      Promise.all([...new Set(intermediates.map(normalize5))].slice(0, MAX_INTERMEDIATES2).map((x) => twoHop(x).catch(() => null)))
    ]);
    return [...direct ? [route([direct.leg], direct.amountOut, [direct.feePips])] : [], ...hops.filter((q) => q !== null)];
  };
  return (await Promise.all(venues2.map((v) => one(v).catch(() => [])))).flat();
}
function assertExecutionChain5(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function assertLegs(r) {
  const bad2 = () => new Error("LB_CALLDATA_MISMATCH");
  if (r.legs.length < 1 || r.legs.length > 2 || r.path.length !== r.legs.length + 1 || r.pools.length !== r.legs.length) throw bad2();
  if (!same5(r.path[0], r.tokenIn) || !same5(r.path[r.path.length - 1], r.tokenOut) || same5(r.tokenIn, r.tokenOut) || same5(r.tokenIn, ETH_PLACEHOLDER3) || same5(r.tokenOut, ETH_PLACEHOLDER3)) throw bad2();
  r.legs.forEach((l, i) => {
    if (!same5(l.from, r.path[i]) || !same5(l.to, r.path[i + 1]) || !same5(l.pair, r.pools[i]) || l.version !== LB_VERSION_V21 && l.version !== LB_VERSION_V22 || !Number.isSafeInteger(l.binStep) || l.binStep <= 0 || l.binStep > 65535) throw bad2();
  });
}
function assertCalldata5(plan) {
  const r = plan.route, bad2 = () => new Error("LB_CALLDATA_MISMATCH");
  assertLegs(r);
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  if (!same5(plan.swap.to, r.router) || !same5(plan.swap.to, plan.approval.spender) || !same5(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  const parsed = ROUTER4.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw bad2();
  const [amountIn, amountOutMin, path, to, deadline] = parsed.args;
  const steps = path.pairBinSteps.map(Number), versions = path.versions.map(Number), tokens = path.tokenPath;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || !same5(to, r.recipient) || Number(deadline) !== plan.deadline) throw bad2();
  if (steps.length !== r.legs.length || versions.length !== r.legs.length || tokens.length !== r.path.length) throw bad2();
  if (steps.some((s, i) => s !== r.legs[i].binStep) || versions.some((s, i) => s !== r.legs[i].version) || tokens.some((t, i) => !same5(t, r.path[i]))) throw bad2();
}
async function buildLbSwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain5(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("LB_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("LB_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("LB_DEADLINE_INVALID");
  const recipient = normalize5(input.recipient), tokenIn = normalize5(input.tokenIn), tokenOut = normalize5(input.tokenOut);
  const router = venue.router.toLowerCase();
  if (recipient === ZERO5 || recipient === router) throw new Error("LB_ADDRESS_INVALID");
  const legs = input.legs.map((l) => ({ from: normalize5(l.from), to: normalize5(l.to), binStep: l.binStep, version: l.version, pair: normalize5(l.pair) }));
  const path = [legs[0]?.from ?? ZERO5, ...legs.map((l) => l.to)];
  const draft = { venueId: venue.id, rpcs: [...venue.rpcs], router, factory: venue.factory?.toLowerCase() ?? null, factoryV21: venue.factoryV21.toLowerCase(), pools: legs.map((l) => l.pair), legs, path, tokenIn, tokenOut, amountIn, recipient, slippageBps, block: 0 };
  assertLegs(draft);
  await assertChain4(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await provePath(venue, legs, amountIn, readers, block, "LB_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("LB_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const pathArg = { pairBinSteps: legs.map((l) => l.binStep), versions: legs.map((l) => l.version), tokenPath: path };
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: ROUTER4.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, pathArg, recipient, deadline]), value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { ...draft, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.lb-route-quote.v1", base.chainId, router, legs.map((l) => [l.pair, l.binStep, l.version]), path, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata5(plan);
  return plan;
}
async function revalidateLbSwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain5(plan.chainId);
  assertCalldata5(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("LB_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, router: r.router, factory: r.factory, factoryV21: r.factoryV21 };
  await assertChain4(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await provePath(ref, r.legs, r.amountIn, readers, block, "LB_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("LB_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/blackhole-route.ts
var BLACKHOLE_VENUES_SCHEMA = "realdex.blackhole-venues.v1";
var MAX_VENUES5 = 10;
var ZERO6 = "0x0000000000000000000000000000000000000000";
var ETH_PLACEHOLDER4 = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var VENUE_KEYS5 = ["id", "label", "kind", "chainId", "rpcs", "router", "factory", "helper"];
var address6 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("BLACKHOLE_VENUES_ADDRESS_INVALID");
  }
};
function parseBlackholeVenues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "BLACKHOLE_VENUES_INVALID");
  if (list.schema !== BLACKHOLE_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES5) throw new Error("BLACKHOLE_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS5, "BLACKHOLE_VENUES_ENTRY_INVALID");
    if (item.kind !== "blackhole-v2") throw new Error("BLACKHOLE_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("BLACKHOLE_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const router = address6(item.router), factory = address6(item.factory), helper = address6(item.helper);
    if ((/* @__PURE__ */ new Set([router, factory, helper])).size !== 3) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "blackhole-v2", chainId: item.chainId, rpcs, router, factory, helper };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
  return venues2;
}
var ROUTE_TUPLE = "(address pair, address from, address to, bool stable, bool concentrated, address receiver)[]";
var FACTORY3 = new Interface(["function getPair(address,address,bool) view returns (address)", "function isPair(address) view returns (bool)", "function isPaused() view returns (bool)", "function getFee(address,bool) view returns (uint256)"]);
var PAIR2 = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function stable() view returns (bool)", "function getReserves() view returns (uint256,uint256,uint256)", "function getAmountOut(uint256,address) view returns (uint256)"]);
var ROUTER5 = new Interface([
  "function factory() view returns (address)",
  "function routerHelper() view returns (address)",
  `function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, ${ROUTE_TUPLE} routes, address to, uint256 deadline) returns (uint256[] amounts)`
]);
var HELPER = new Interface([`function getAmountsOut(uint256 amountIn, ${ROUTE_TUPLE} routes) returns (uint256[] amounts, uint256[] priceBeforeSwap, uint256[] priceAfterSwap)`]);
var same6 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord5 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var word6 = (data) => {
  if (!isWord5(data)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  return BigInt(data);
};
var wordAddress8 = (data) => {
  if (!isWord5(data)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var wordBool3 = (data) => {
  const v = word6(data);
  if (v > 1n) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  return v === 1n;
};
var normalize6 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("BLACKHOLE_ADDRESS_INVALID");
  }
};
var newCtx5 = () => ({ linkage: /* @__PURE__ */ new Map() });
async function assertChain5(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("BLACKHOLE_CHAIN_MISMATCH");
}
async function assertLinkage4(v, readers, block, ctx) {
  const key = `${v.chainId}|${v.router}|${v.factory}|${v.helper}|${block}`;
  let linked = ctx.linkage.get(key);
  if (!linked) {
    linked = (async () => {
      const call = (to, data) => readers.call(v.rpcs, to, data, block);
      const [factory, helper, paused] = await Promise.all([call(v.router, ROUTER5.encodeFunctionData("factory")), call(v.router, ROUTER5.encodeFunctionData("routerHelper")), call(v.factory, FACTORY3.encodeFunctionData("isPaused"))]);
      if (wordAddress8(factory) !== v.factory.toLowerCase() || wordAddress8(helper) !== v.helper.toLowerCase()) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
      if (wordBool3(paused)) throw new Error("BLACKHOLE_POOL_PAUSED");
    })();
    ctx.linkage.set(key, linked);
    linked.catch(() => ctx.linkage.delete(key));
  }
  return linked;
}
var asRejection3 = (code) => (reason) => {
  if (reason instanceof Error && (isRpcReadFailure(reason) || reason.message.startsWith("BLACKHOLE_"))) throw reason;
  throw new Error(code);
};
async function proveSwap3(v, from, to, stable, amountIn, readers, block, failure, ctx = newCtx5(), expectedPair, receiver = ZERO6) {
  if (from === to) throw new Error("BLACKHOLE_ROUTE_INVALID");
  await assertLinkage4(v, readers, block, ctx);
  const call = (target, data) => readers.call(v.rpcs, target, data, block);
  const pair = wordAddress8(await call(v.factory, FACTORY3.encodeFunctionData("getPair", [from, to, stable])).catch(asRejection3(failure)));
  if (pair === ZERO6) throw new Error(failure);
  if (expectedPair && !same6(pair, expectedPair)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  const [isPair, t0, t1, st, reserves, fee] = await Promise.all([
    call(v.factory, FACTORY3.encodeFunctionData("isPair", [pair])),
    call(pair, PAIR2.encodeFunctionData("token0")),
    call(pair, PAIR2.encodeFunctionData("token1")),
    call(pair, PAIR2.encodeFunctionData("stable")),
    call(pair, PAIR2.encodeFunctionData("getReserves")),
    call(v.factory, FACTORY3.encodeFunctionData("getFee", [pair, stable]))
  ]);
  const [lo, hi] = BigInt(from) < BigInt(to) ? [from, to] : [to, from];
  if (!wordBool3(isPair) || wordAddress8(t0) !== lo.toLowerCase() || wordAddress8(t1) !== hi.toLowerCase() || wordBool3(st) !== stable || !/^0x[0-9a-f]{192}$/i.test(reserves)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  if (BigInt("0x" + reserves.slice(2, 66)) <= 0n || BigInt("0x" + reserves.slice(66, 130)) <= 0n) throw new Error(failure);
  const bps = word6(fee);
  if (bps > 500n) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  const [fromPair, fromHelper] = await Promise.all([
    call(pair, PAIR2.encodeFunctionData("getAmountOut", [amountIn, from])).catch(asRejection3(failure)),
    call(v.helper, HELPER.encodeFunctionData("getAmountsOut", [amountIn, [{ pair, from, to, stable, concentrated: false, receiver }]])).catch(asRejection3(failure))
  ]);
  const amountOut = word6(fromPair);
  let amounts;
  try {
    amounts = HELPER.decodeFunctionResult("getAmountsOut", fromHelper)[0].map(BigInt);
  } catch {
    throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  }
  if (amounts.length !== 2 || amounts[0] !== amountIn || amounts[1] !== amountOut) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  if (amountOut <= 0n) throw new Error(failure);
  return { pair, stable, amountOut, feePips: Number(bps) * 100 };
}
async function quoteBlackholePool(v, from, to, stable, amount, readers) {
  await assertChain5(v, readers);
  return proveSwap3(v, normalize6(from), normalize6(to), stable, amount, readers, await readers.head(v.rpcs), "BLACKHOLE_POOL_NOT_FOUND");
}
async function quoteBlackholeVenues(venues2, tokenIn, tokenOut, amountIn, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("BLACKHOLE_AMOUNT_INVALID");
  const a = normalize6(tokenIn), b2 = normalize6(tokenOut);
  if (a === b2 || a === ETH_PLACEHOLDER4 || b2 === ETH_PLACEHOLDER4) throw new Error("BLACKHOLE_ROUTE_INVALID");
  const one = async (v) => {
    await assertChain5(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx5();
    const tries = await Promise.all([true, false].map((stable) => proveSwap3(v, a, b2, stable, amountIn, readers, block, "BLACKHOLE_POOL_NOT_FOUND", ctx).catch(() => null)));
    return tries.filter((p) => p !== null).map((p) => ({ id: `blackhole:${v.id}:${p.stable ? "s" : "v"}`, venueId: v.id, label: v.label, chainId: v.chainId, stable: p.stable, path: [a, b2], pools: [p.pair], fees: [p.feePips], tokenIn: a, tokenOut: b2, amountIn, amountOut: p.amountOut, hops: 1, best: false }));
  };
  return (await Promise.all(venues2.map((v) => one(v).catch(() => [])))).flat();
}
function assertExecutionChain6(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function assertCalldata6(plan) {
  const r = plan.route, bad2 = () => new Error("BLACKHOLE_CALLDATA_MISMATCH");
  if (r.path.length !== 2 || r.pools.length !== 1 || !same6(r.path[0], r.tokenIn) || !same6(r.path[1], r.tokenOut) || same6(r.tokenIn, r.tokenOut) || same6(r.tokenIn, ETH_PLACEHOLDER4) || same6(r.tokenOut, ETH_PLACEHOLDER4)) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  if (!same6(plan.swap.to, r.router) || !same6(plan.swap.to, plan.approval.spender) || !same6(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  const parsed = ROUTER5.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw bad2();
  const [amountIn, amountOutMin, routes, to, deadline] = parsed.args;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || !same6(to, r.recipient) || Number(deadline) !== plan.deadline) throw bad2();
  if (routes.length !== 1) throw bad2();
  const leg = routes[0];
  if (!same6(leg.pair, r.pools[0]) || !same6(leg.from, r.tokenIn) || !same6(leg.to, r.tokenOut) || leg.stable !== r.stable || leg.concentrated !== false || !same6(leg.receiver, r.recipient)) throw bad2();
}
async function buildBlackholeSwapPlan(input) {
  const { venue, stable, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain6(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("BLACKHOLE_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("BLACKHOLE_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("BLACKHOLE_DEADLINE_INVALID");
  const recipient = normalize6(input.recipient), tokenIn = normalize6(input.tokenIn), tokenOut = normalize6(input.tokenOut);
  const router = venue.router.toLowerCase();
  if (recipient === ZERO6 || recipient === router) throw new Error("BLACKHOLE_ADDRESS_INVALID");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER4 || tokenOut === ETH_PLACEHOLDER4) throw new Error("BLACKHOLE_ROUTE_INVALID");
  await assertChain5(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap3(venue, tokenIn, tokenOut, stable, amountIn, readers, block, "BLACKHOLE_POOL_NOT_FOUND", newCtx5(), input.pair ? normalize6(input.pair) : void 0, recipient);
  if (proof.pair === router || proof.pair === recipient) throw new Error("BLACKHOLE_ADDRESS_INVALID");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("BLACKHOLE_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const routes = [{ pair: proof.pair, from: tokenIn, to: tokenOut, stable, concentrated: false, receiver: recipient }];
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: ROUTER5.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, routes, recipient, deadline]), value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], router, factory: venue.factory.toLowerCase(), helper: venue.helper.toLowerCase(), pools: [proof.pair], path: [tokenIn, tokenOut], stable, tokenIn, tokenOut, amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.blackhole-route-quote.v1", base.chainId, router, proof.pair, stable, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata6(plan);
  return plan;
}
async function revalidateBlackholeSwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain6(plan.chainId);
  assertCalldata6(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("BLACKHOLE_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, router: r.router, factory: r.factory, helper: r.helper };
  await assertChain5(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap3(ref, r.tokenIn, r.tokenOut, r.stable, r.amountIn, readers, block, "BLACKHOLE_IDENTITY_MISMATCH", newCtx5(), r.pools[0], r.recipient);
  if (proof.amountOut < plan.amountOutMin) throw new Error("BLACKHOLE_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/curve-route.ts
var CURVE_VENUES_SCHEMA = "realdex.curve-venues.v1";
var MAX_VENUES6 = 10;
var MAX_REGISTRIES = 8;
var MAX_INDEX = 6;
var MAX_PRICED = 10;
var MAX_RETURNED = 3;
var ZERO7 = "0x0000000000000000000000000000000000000000";
var ETH_PLACEHOLDER5 = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var VENUE_KEYS6 = ["id", "label", "kind", "chainId", "rpcs", "registries"];
var address7 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("CURVE_VENUES_ADDRESS_INVALID");
  }
};
function parseCurveVenues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "CURVE_VENUES_INVALID");
  if (list.schema !== CURVE_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES6) throw new Error("CURVE_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS6, "CURVE_VENUES_ENTRY_INVALID");
    if (item.kind !== "curve") throw new Error("CURVE_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("CURVE_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    if (!Array.isArray(item.registries) || item.registries.length < 1 || item.registries.length > MAX_REGISTRIES) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    const registries = item.registries.map(address7);
    if (new Set(registries).size !== registries.length || registries.includes(ZERO7)) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "curve", chainId: item.chainId, rpcs, registries };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("CURVE_VENUES_ENTRY_INVALID");
  return venues2;
}
var REGISTRY = new Interface(["function find_pool_for_coins(address,address,uint256) view returns (address)", "function get_coin_indices(address,address,address) view returns (int128,int128,bool)"]);
var POOL3 = new Interface([
  "function coins(uint256) view returns (address)",
  "function base_coins(uint256) view returns (address)",
  "function get_dy(int128,int128,uint256) view returns (uint256)",
  "function get_dy(uint256,uint256,uint256) view returns (uint256)",
  "function get_dy_underlying(int128,int128,uint256) view returns (uint256)",
  "function get_dy_underlying(uint256,uint256,uint256) view returns (uint256)",
  "function exchange(int128,int128,uint256,uint256)",
  "function exchange(uint256,uint256,uint256,uint256)",
  "function exchange_underlying(int128,int128,uint256,uint256)",
  "function exchange_underlying(uint256,uint256,uint256,uint256)"
]);
var ERC203 = new Interface(["function balanceOf(address) view returns (uint256)"]);
var SIG = {
  int128: { dy: "get_dy(int128,int128,uint256)", dyU: "get_dy_underlying(int128,int128,uint256)", ex: "exchange(int128,int128,uint256,uint256)", exU: "exchange_underlying(int128,int128,uint256,uint256)" },
  uint256: { dy: "get_dy(uint256,uint256,uint256)", dyU: "get_dy_underlying(uint256,uint256,uint256)", ex: "exchange(uint256,uint256,uint256,uint256)", exU: "exchange_underlying(uint256,uint256,uint256,uint256)" }
};
var same7 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord6 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var word7 = (data) => {
  if (!isWord6(data)) throw new Error("CURVE_IDENTITY_MISMATCH");
  return BigInt(data);
};
var wordAddress9 = (data) => {
  if (!isWord6(data)) throw new Error("CURVE_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var normalize7 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("CURVE_ADDRESS_INVALID");
  }
};
async function assertChain6(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("CURVE_CHAIN_MISMATCH");
}
async function listPools(v, a, b2, call) {
  let failure = null;
  const rows = await Promise.all(v.registries.map((registry) => Promise.all(Array.from({ length: MAX_INDEX }, async (_, i) => {
    try {
      const pool = wordAddress9(await call(registry, REGISTRY.encodeFunctionData("find_pool_for_coins", [a, b2, i])));
      return pool === ZERO7 ? null : { pool, registry };
    } catch (error) {
      if (isRpcReadFailure(error)) failure = error;
      return null;
    }
  }))));
  const seen = /* @__PURE__ */ new Set(), out = [];
  for (const row of rows) for (const p of row) if (p && !seen.has(p.pool)) {
    seen.add(p.pool);
    out.push(p);
  }
  if (!out.length && failure) throw failure;
  return out;
}
async function readIndices(registry, pool, a, b2, call) {
  const raw = await call(registry, REGISTRY.encodeFunctionData("get_coin_indices", [pool, a, b2]));
  if (!/^0x[0-9a-f]{128}([0-9a-f]{64})?$/i.test(raw)) throw new Error("CURVE_IDENTITY_MISMATCH");
  const i = BigInt("0x" + raw.slice(2, 66)), j = BigInt("0x" + raw.slice(66, 130));
  if (i > 7n || j > 7n || i === j) throw new Error("CURVE_IDENTITY_MISMATCH");
  return { i: Number(i), j: Number(j) };
}
async function namedPools(v, a, b2, named, call) {
  const seen = /* @__PURE__ */ new Set(), out = [];
  const rows = await Promise.all([...new Set(named.map((p) => p.toLowerCase()))].slice(0, MAX_PRICED).map(async (pool) => {
    for (const registry of v.registries) {
      try {
        await readIndices(registry, pool, a, b2, call);
        return { pool, registry };
      } catch (error) {
        if (isRpcReadFailure(error)) throw error;
      }
    }
    return null;
  }));
  for (const row of rows) if (row && !seen.has(row.pool)) {
    seen.add(row.pool);
    out.push(row);
  }
  return out;
}
async function readDy(pool, s, amount, call, family) {
  const fams = family ? [family] : ["int128", "uint256"];
  let last = new Error("CURVE_POOL_NOT_FOUND");
  for (const f of fams) {
    try {
      return { family: f, amountOut: word7(await call(pool, POOL3.encodeFunctionData(s.underlying ? SIG[f].dyU : SIG[f].dy, [s.i, s.j, amount]))) };
    } catch (error) {
      if (isRpcReadFailure(error)) throw error;
      last = error;
    }
  }
  throw last;
}
async function coinAt(pool, k, underlying, call) {
  if (!underlying) return wordAddress9(await call(pool, POOL3.encodeFunctionData("coins", [k])));
  return wordAddress9(await call(pool, k === 0 ? POOL3.encodeFunctionData("coins", [0]) : POOL3.encodeFunctionData("base_coins", [k - 1])));
}
async function proveBalance(pool, s, b2, out, call) {
  if (s.underlying) return;
  if (word7(await call(b2, ERC203.encodeFunctionData("balanceOf", [pool]))) < out) throw new Error("CURVE_POOL_NOT_FOUND");
}
async function priceListed(l, a, b2, amount, call, family) {
  try {
    const { i, j } = await readIndices(l.registry, l.pool, a, b2, call);
    const quote = (underlying) => readDy(l.pool, { i, j, underlying }, amount, call, family);
    const [ci, cj, plain] = await Promise.all([coinAt(l.pool, i, false, call).catch(rethrowRead), coinAt(l.pool, j, false, call).catch(rethrowRead), quote(false).catch(rethrowRead)]);
    if (ci === a && cj === b2) return plain && plain.amountOut > 0n ? { ...l, i, j, underlying: false, ...plain } : null;
    const [ui, uj] = await Promise.all([coinAt(l.pool, i, true, call).catch(rethrowRead), coinAt(l.pool, j, true, call).catch(rethrowRead)]);
    if (ui !== a || uj !== b2) return null;
    const dy = await quote(true);
    return dy.amountOut > 0n ? { ...l, i, j, underlying: true, ...dy } : null;
  } catch (error) {
    if (isRpcReadFailure(error)) throw error;
    return null;
  }
}
var rethrowRead = (error) => {
  if (isRpcReadFailure(error)) throw error;
  return null;
};
var asProof = (p) => ({ pool: p.pool, registry: p.registry, i: p.i, j: p.j, underlying: p.underlying, family: p.family, amountOut: p.amountOut });
async function proveSwap4(v, a, b2, pool, amount, call, expect) {
  const listed = (await listPools(v, a, b2, call)).find((l) => l.pool === pool);
  if (!listed) throw new Error("CURVE_IDENTITY_MISMATCH");
  const priced = await priceListed(listed, a, b2, amount, call, expect?.family);
  if (!priced) throw new Error("CURVE_POOL_NOT_FOUND");
  if (expect && (priced.i !== expect.i || priced.j !== expect.j || priced.underlying !== expect.underlying)) throw new Error("CURVE_IDENTITY_MISMATCH");
  await proveBalance(pool, priced, b2, priced.amountOut, call);
  return asProof(priced);
}
async function quoteCurvePool(v, pool, from, to, amount, readers, expect) {
  await assertChain6(v, readers);
  const block = await readers.head(v.rpcs);
  return proveSwap4(v, normalize7(from), normalize7(to), normalize7(pool), amount, (t, d) => readers.call(v.rpcs, t, d, block), expect);
}
async function quoteCurveVenues(venues2, tokenIn, tokenOut, amountIn, readers, named = []) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CURVE_AMOUNT_INVALID");
  const a = normalize7(tokenIn), b2 = normalize7(tokenOut);
  if (a === b2 || a === ETH_PLACEHOLDER5 || b2 === ETH_PLACEHOLDER5) throw new Error("CURVE_ROUTE_INVALID");
  const one = async (v) => {
    await assertChain6(v, readers);
    const block = await readers.head(v.rpcs);
    const call = (t, d) => readers.call(v.rpcs, t, d, block);
    const pointed = named.length ? await namedPools(v, a, b2, named, call) : [];
    const listed = pointed.length ? pointed : (await listPools(v, a, b2, call)).slice(0, MAX_PRICED);
    const priced = (await Promise.all(listed.map((l) => priceListed(l, a, b2, amountIn, call).catch(() => null)))).filter((p) => p !== null);
    priced.sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1);
    const proven = await Promise.all(priced.slice(0, MAX_RETURNED).map((p) => proveBalance(p.pool, p, b2, p.amountOut, call).then(() => p, () => null)));
    return proven.filter((p) => p !== null).map((p) => ({ id: `curve:${v.id}:${p.pool}`, venueId: v.id, label: v.label, chainId: v.chainId, pool: p.pool, i: p.i, j: p.j, underlying: p.underlying, family: p.family, path: [a, b2], pools: [p.pool], fees: [0], tokenIn: a, tokenOut: b2, amountIn, amountOut: p.amountOut, hops: 1, best: false }));
  };
  return (await Promise.all(venues2.map((v) => one(v).catch(() => [])))).flat();
}
function assertExecutionChain7(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function assertCalldata7(plan) {
  const r = plan.route, bad2 = () => new Error("CURVE_CALLDATA_MISMATCH");
  if (r.path.length !== 2 || r.pools.length !== 1 || !same7(r.path[0], r.tokenIn) || !same7(r.path[1], r.tokenOut) || same7(r.tokenIn, r.tokenOut) || same7(r.tokenIn, ETH_PLACEHOLDER5) || same7(r.tokenOut, ETH_PLACEHOLDER5)) throw bad2();
  if (!same7(plan.swap.to, r.pools[0]) || !same7(plan.approval.spender, r.pools[0]) || !same7(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  if (plan.amountOutMin <= 0n || plan.amountOutMin > plan.expectedOut) throw bad2();
  const parsed = POOL3.parseTransaction({ data: plan.swap.data, value: 0n });
  const sig = r.underlying ? SIG[r.family].exU : SIG[r.family].ex;
  if (!parsed || parsed.signature !== sig) throw bad2();
  const [i, j, dx, minDy] = parsed.args;
  if (Number(i) !== r.i || Number(j) !== r.j || BigInt(dx) !== r.amountIn || BigInt(minDy) !== plan.amountOutMin) throw bad2();
}
async function buildCurveSwapPlan(input) {
  const { venue, amountIn, slippageBps, readers } = input;
  assertExecutionChain7(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CURVE_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("CURVE_SLIPPAGE_INVALID");
  const recipient = normalize7(input.recipient), sender = normalize7(input.sender), tokenIn = normalize7(input.tokenIn), tokenOut = normalize7(input.tokenOut), pool = normalize7(input.pool);
  if (recipient === ZERO7 || recipient !== sender) throw new Error("CURVE_RECIPIENT_UNSUPPORTED");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER5 || tokenOut === ETH_PLACEHOLDER5) throw new Error("CURVE_ROUTE_INVALID");
  if (pool === recipient || pool === tokenIn || pool === tokenOut) throw new Error("CURVE_ADDRESS_INVALID");
  await assertChain6(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap4(venue, tokenIn, tokenOut, pool, amountIn, (t, d) => readers.call(venue.rpcs, t, d, block), input.expect);
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("CURVE_AMOUNT_INVALID");
  const sig = proof.underlying ? SIG[proof.family].exU : SIG[proof.family].ex;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: pool, amount: amountIn },
    swap: { to: pool, data: POOL3.encodeFunctionData(sig, [proof.i, proof.j, amountIn, amountOutMin]), value: 0n },
    amountOutMin,
    expectedOut,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], registries: [...venue.registries], pools: [pool], path: [tokenIn, tokenOut], i: proof.i, j: proof.j, underlying: proof.underlying, family: proof.family, tokenIn, tokenOut, amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.curve-route-quote.v1", base.chainId, pool, proof.i, proof.j, proof.underlying, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata7(plan);
  return plan;
}
async function revalidateCurveSwapPlan(plan, readers) {
  assertExecutionChain7(plan.chainId);
  assertCalldata7(plan);
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, registries: r.registries };
  await assertChain6(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap4(ref, r.tokenIn, r.tokenOut, r.pools[0], r.amountIn, (t, d) => readers.call(r.rpcs, t, d, block), { i: r.i, j: r.j, underlying: r.underlying, family: r.family });
  if (proof.amountOut < plan.amountOutMin) throw new Error("CURVE_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
function curveHop(venue, pool, tokenIn, tokenOut, expect) {
  return {
    venueId: venue.id,
    pool,
    tokenIn,
    tokenOut,
    paysSender: true,
    quote: async (amountIn, readers) => {
      try {
        const p = await quoteCurvePool(venue, pool, tokenIn, tokenOut, amountIn, readers, expect);
        return p.amountOut > 0n ? p.amountOut : null;
      } catch {
        return null;
      }
    },
    build: (a) => buildCurveSwapPlan({ venue, pool, tokenIn, tokenOut, amountIn: a.amountIn, slippageBps: a.slippageBps, recipient: a.sender, sender: a.sender, readers: a.readers, ...expect ? { expect } : {} })
  };
}

// ../engine/clamm-route.ts
var CLAMM_VENUES_SCHEMA = "realdex.clamm-venues.v1";
var MAX_VENUES7 = 40;
var MAX_INTERMEDIATES3 = 4;
var MAX_PARAMS = 12;
var ZERO8 = "0x0000000000000000000000000000000000000000";
var ETH_PLACEHOLDER6 = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var VENUE_KEYS7 = ["id", "label", "kind", "chainId", "rpcs", "style", "factory", "quoter", "router", "params"];
var VENUE_KEYS_INTEGRAL = [...VENUE_KEYS7, "deployers"];
var STYLES = ["fee-v1", "fee-dyn", "ramses", "algebra", "algebra-struct", "algebra-integral"];
var isFee = (style) => style === "fee-v1" || style === "fee-dyn";
var abiOf = (style) => style === "fee-dyn" ? "fee-v1" : style;
var isAlgebra = (style) => style === "algebra" || style === "algebra-struct";
var isIntegral = (style) => style === "algebra-integral";
var address8 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("CLAMM_VENUES_ADDRESS_INVALID");
  }
};
function parseClammVenues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (keys.some((key) => !(key in item)) || Object.keys(item).some((name) => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "CLAMM_VENUES_INVALID");
  if (list.schema !== CLAMM_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES7) throw new Error("CLAMM_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, value?.style === "algebra-integral" ? VENUE_KEYS_INTEGRAL : VENUE_KEYS7, "CLAMM_VENUES_ENTRY_INVALID");
    if (item.kind !== "clamm" || typeof item.style !== "string" || !STYLES.includes(item.style)) throw new Error("CLAMM_VENUES_KIND_UNSUPPORTED");
    const style = item.style;
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("CLAMM_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const params = item.params;
    const max = isFee(style) ? 1e5 : 8388607;
    if (!Array.isArray(params) || params.length > MAX_PARAMS || (isAlgebra(style) ? params.length !== 0 : params.length < 1) || params.some((p) => !Number.isInteger(p) || p < 1 || p > max) || new Set(params).size !== params.length) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    const factory = address8(item.factory), quoter = address8(item.quoter), router = address8(item.router);
    if ((/* @__PURE__ */ new Set([factory, quoter, router])).size !== 3) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    let deployers;
    if (isIntegral(style)) {
      if (!Array.isArray(item.deployers) || item.deployers.length < 1 || item.deployers.length > MAX_PARAMS) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
      deployers = item.deployers.map(address8);
      if ((/* @__PURE__ */ new Set([...deployers, factory, quoter, router])).size !== deployers.length + 3 || params.some((p, i) => p !== i + 1) || params.length !== deployers.length) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    }
    return { id: item.id, label: item.label, kind: "clamm", chainId: item.chainId, rpcs, style, factory, quoter, router, params: [...params], ...deployers ? { deployers } : {} };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
  return venues2;
}
var FACTORY4 = {
  getPoolFee: new Interface(["function getPool(address,address,uint24) view returns (address)"]),
  getPoolTs: new Interface(["function getPool(address,address,int24) view returns (address)"]),
  poolByPair: new Interface(["function poolByPair(address,address) view returns (address)"]),
  customPool: new Interface(["function customPoolByPair(address deployer, address tokenA, address tokenB) view returns (address)"]),
  deployer: new Interface(["function ramsesV3PoolDeployer() view returns (address)"])
};
var POOL4 = new Interface([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function factory() view returns (address)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function globalState() view returns (uint160 price, int24 tick, uint16 fee, uint16 a, uint8 b, bool c)"
]);
var OWNER = new Interface(["function factory() view returns (address)", "function deployer() view returns (address)"]);
var QUOTER2 = {
  "fee-v1": new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  ramses: new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  algebra: new Interface(["function quoteExactInputSingle(address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  "algebra-struct": new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) params) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  "algebra-integral": new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, address deployer, uint256 amountIn, uint160 limitSqrtPrice) params) returns (uint256 amountOut)"])
};
var EXACT_INPUT = "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)";
var ROUTER6 = {
  "fee-v1": new Interface(["function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)", EXACT_INPUT]),
  ramses: new Interface(["function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)", EXACT_INPUT]),
  algebra: new Interface(["function exactInputSingle((address tokenIn, address tokenOut, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 limitSqrtPrice) params) payable returns (uint256 amountOut)", EXACT_INPUT])
};
var ROUTER_INTEGRAL = new Interface(["function exactInputSingle((address tokenIn, address tokenOut, address deployer, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 limitSqrtPrice) params) payable returns (uint256 amountOut)"]);
var routerOf = (style) => style === "algebra-struct" ? ROUTER6.algebra : isIntegral(style) ? ROUTER_INTEGRAL : ROUTER6[abiOf(style)];
var same8 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord7 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var wordAddress10 = (data) => {
  if (!isWord7(data)) throw new Error("CLAMM_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var wordInt = (data) => {
  if (!isWord7(data)) throw new Error("CLAMM_IDENTITY_MISMATCH");
  return BigInt(data);
};
var normalize8 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("CLAMM_ADDRESS_INVALID");
  }
};
var firstWord = (raw) => {
  if (typeof raw !== "string" || !/^0x[0-9a-f]{64,}$/i.test(raw)) throw new Error("CLAMM_IDENTITY_MISMATCH");
  return BigInt("0x" + raw.slice(2, 66));
};
function encodeClammPath(style, legs) {
  if (legs.length < 1 || legs.length > 2) throw new Error("CLAMM_ROUTE_INVALID");
  const types = ["address"], values = [normalize8(legs[0].from)];
  for (const leg of legs) {
    if (!isAlgebra(style)) {
      if (!Number.isInteger(leg.param) || leg.param < 1 || leg.param > 8388607) throw new Error("CLAMM_ROUTE_INVALID");
      types.push("uint24");
      values.push(leg.param);
    }
    types.push("address");
    values.push(normalize8(leg.to));
  }
  return solidityPacked(types, values).toLowerCase();
}
var deployerOf = (v, param) => {
  const d = v.deployers?.[param - 1];
  if (!d) throw new Error("CLAMM_ROUTE_INVALID");
  return d;
};
var newCtx6 = () => ({ linkage: /* @__PURE__ */ new Map() });
async function assertChain7(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("CLAMM_CHAIN_MISMATCH");
}
async function assertLinkage5(v, readers, block, ctx) {
  const key = `${v.chainId}|${v.style}|${v.factory}|${v.router}|${v.quoter}|${block}`;
  let linked = ctx.linkage.get(key);
  if (!linked) {
    const call = (to, data) => readers.call(v.rpcs, to, data, block);
    linked = (async () => {
      if (v.style === "ramses") {
        const [deployer, r, q] = await Promise.all([call(v.factory, FACTORY4.deployer.encodeFunctionData("ramsesV3PoolDeployer")), call(v.router, OWNER.encodeFunctionData("deployer")), call(v.quoter, OWNER.encodeFunctionData("deployer"))]);
        const d = wordAddress10(deployer);
        if (d === ZERO8 || wordAddress10(r) !== d || wordAddress10(q) !== d) throw new Error("CLAMM_IDENTITY_MISMATCH");
      } else {
        const [r, q] = await Promise.all([call(v.router, OWNER.encodeFunctionData("factory")), call(v.quoter, OWNER.encodeFunctionData("factory"))]);
        if (wordAddress10(r) !== v.factory.toLowerCase() || wordAddress10(q) !== v.factory.toLowerCase()) throw new Error("CLAMM_IDENTITY_MISMATCH");
      }
    })();
    ctx.linkage.set(key, linked);
    linked.catch(() => ctx.linkage.delete(key));
  }
  return linked;
}
var listPoolData = (v, from, to, param) => isFee(v.style) ? FACTORY4.getPoolFee.encodeFunctionData("getPool", [from, to, param]) : isIntegral(v.style) ? FACTORY4.customPool.encodeFunctionData("customPoolByPair", [deployerOf(v, param), from, to]) : v.style === "ramses" ? FACTORY4.getPoolTs.encodeFunctionData("getPool", [from, to, param]) : FACTORY4.poolByPair.encodeFunctionData("poolByPair", [from, to]);
var quoteSingleData = (v, from, to, param, amount) => {
  const i = QUOTER2[abiOf(v.style)];
  if (v.style === "algebra") return i.encodeFunctionData("quoteExactInputSingle", [from, to, amount, 0n]);
  if (v.style === "algebra-struct") return i.encodeFunctionData("quoteExactInputSingle", [{ tokenIn: from, tokenOut: to, amountIn: amount, limitSqrtPrice: 0n }]);
  if (isIntegral(v.style)) return QUOTER2["algebra-integral"].encodeFunctionData("quoteExactInputSingle", [{ tokenIn: from, tokenOut: to, deployer: deployerOf(v, param), amountIn: amount, limitSqrtPrice: 0n }]);
  return i.encodeFunctionData("quoteExactInputSingle", [isFee(v.style) ? { tokenIn: from, tokenOut: to, amountIn: amount, fee: param, sqrtPriceLimitX96: 0n } : { tokenIn: from, tokenOut: to, amountIn: amount, tickSpacing: param, sqrtPriceLimitX96: 0n }]);
};
async function listedPool(v, from, to, param, readers, block) {
  return wordAddress10(await readers.call(v.rpcs, v.factory, listPoolData(v, from, to, param), block));
}
async function proveLeg2(v, leg, readers, block, failure) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const listed = await listedPool(v, leg.from, leg.to, leg.param, readers, block);
  if (listed === ZERO8) throw new Error(failure);
  if (listed !== leg.pool.toLowerCase()) throw new Error("CLAMM_IDENTITY_MISMATCH");
  const extra = v.style === "fee-v1" ? [POOL4.encodeFunctionData("fee")] : v.style === "ramses" ? [POOL4.encodeFunctionData("tickSpacing")] : [];
  const [t0, t1, pf, l, ...rest] = await Promise.all([POOL4.encodeFunctionData("token0"), POOL4.encodeFunctionData("token1"), POOL4.encodeFunctionData("factory"), POOL4.encodeFunctionData("liquidity"), ...extra].map((data) => call(listed, data)));
  const [lo, hi] = BigInt(leg.from) < BigInt(leg.to) ? [leg.from, leg.to] : [leg.to, leg.from];
  if (wordAddress10(t0) !== lo.toLowerCase() || wordAddress10(t1) !== hi.toLowerCase() || wordAddress10(pf) !== v.factory.toLowerCase()) throw new Error("CLAMM_IDENTITY_MISMATCH");
  if (rest.length && wordInt(rest[0]) !== BigInt(leg.param)) throw new Error("CLAMM_IDENTITY_MISMATCH");
  if (wordInt(l) <= 0n) throw new Error(failure);
}
async function quoteLegs2(v, legs, amount, readers, block, failure) {
  if (legs.length !== 1 && isIntegral(v.style)) throw new Error("CLAMM_ROUTE_INVALID");
  const data = legs.length === 1 ? quoteSingleData(v, legs[0].from, legs[0].to, legs[0].param, amount) : QUOTER2[abiOf(v.style)].encodeFunctionData("quoteExactInput", [encodeClammPath(v.style, legs), amount]);
  const raw = await readers.call(v.rpcs, v.quoter, data, block).catch((reason) => {
    if (reason instanceof Error && isRpcReadFailure(reason)) throw reason;
    throw new Error(failure);
  });
  const out = firstWord(raw);
  if (out <= 0n) throw new Error(failure);
  return out;
}
async function provePath2(v, legs, amountIn, readers, block, failure, ctx = newCtx6()) {
  await assertLinkage5(v, readers, block, ctx);
  await Promise.all(legs.map((leg) => proveLeg2(v, leg, readers, block, failure)));
  return { amountOut: await quoteLegs2(v, legs, amountIn, readers, block, failure) };
}
async function quoteClammRoute(v, legs, amount, readers) {
  await assertChain7(v, readers);
  return provePath2(v, legs, amount, readers, await readers.head(v.rpcs), "CLAMM_POOL_NOT_FOUND");
}
var tagOf2 = (legs) => legs.map((l) => l.param ? String(l.param) : "a").join("-");
async function quoteClammVenues(venues2, tokenIn, tokenOut, amountIn, intermediates, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CLAMM_AMOUNT_INVALID");
  const a = normalize8(tokenIn), b2 = normalize8(tokenOut);
  if (a === b2 || a === ETH_PLACEHOLDER6 || b2 === ETH_PLACEHOLDER6) throw new Error("CLAMM_ROUTE_INVALID");
  const one = async (v) => {
    await assertChain7(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx6();
    await assertLinkage5(v, readers, block, ctx);
    const params = isAlgebra(v.style) ? [0] : v.params;
    const bestLeg = async (from, to, amount) => {
      const tries = await Promise.all(params.map(async (param) => {
        try {
          const pool = await listedPool(v, from, to, param, readers, block);
          if (pool === ZERO8) return null;
          const leg = { from, to, param, pool };
          return { leg, amountOut: await quoteLegs2(v, [leg], amount, readers, block, "CLAMM_POOL_NOT_FOUND") };
        } catch (error) {
          if (error instanceof Error && isRpcReadFailure(error)) throw error;
          return null;
        }
      }));
      return tries.filter((t) => t !== null).sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1)[0] ?? null;
    };
    const feeOf = async (leg) => {
      if (v.style === "fee-v1") return leg.param;
      const liveFee = v.style === "ramses" || v.style === "fee-dyn";
      const data = liveFee ? POOL4.encodeFunctionData("fee") : POOL4.encodeFunctionData("globalState");
      const raw = await readers.call(v.rpcs, leg.pool, data, block);
      if (liveFee) return Number(wordInt(raw));
      if (typeof raw !== "string" || !/^0x[0-9a-f]{64,}$/i.test(raw) || raw.length < 2 + 64 * 3) throw new Error("CLAMM_IDENTITY_MISMATCH");
      return Number(BigInt("0x" + raw.slice(2 + 128, 2 + 192)));
    };
    const route = async (legs, amountOut) => {
      const path = [legs[0].from, ...legs.map((l) => l.to)];
      const fees = await Promise.all(legs.map(feeOf));
      return { id: `clamm:${v.id}:${tagOf2(legs)}${legs.length === 2 ? "@" + path[1].slice(2, 8) : ""}`, venueId: v.id, label: v.label, chainId: v.chainId, style: v.style, legs, path, pools: legs.map((l) => l.pool), fees, tokenIn: a, tokenOut: b2, amountIn, amountOut, hops: legs.length === 1 ? 1 : 2, best: false };
    };
    const twoHop = async (x) => {
      if (x === a || x === b2) return null;
      if (isIntegral(v.style)) return null;
      const first = await bestLeg(a, x, amountIn);
      if (!first) return null;
      const second = await bestLeg(x, b2, first.amountOut);
      if (!second) return null;
      const legs = [first.leg, second.leg];
      const whole = await quoteLegs2(v, legs, amountIn, readers, block, "CLAMM_POOL_NOT_FOUND");
      return route(legs, whole);
    };
    const [direct, hops] = await Promise.all([
      bestLeg(a, b2, amountIn).then((d) => d ? route([d.leg], d.amountOut) : null),
      Promise.all([...new Set(intermediates.map(normalize8))].slice(0, MAX_INTERMEDIATES3).map((x) => twoHop(x).catch((error) => {
        if (error instanceof Error && isRpcReadFailure(error)) throw error;
        return null;
      })))
    ]);
    return [...direct ? [direct] : [], ...hops.filter((q) => q !== null)];
  };
  return (await Promise.all(venues2.map((v) => one(v).catch(() => [])))).flat();
}
function assertExecutionChain8(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function assertLegs2(r) {
  const bad2 = () => new Error("CLAMM_CALLDATA_MISMATCH");
  if (!STYLES.includes(r.style) || r.legs.length < 1 || r.legs.length > 2 || r.path.length !== r.legs.length + 1 || r.pools.length !== r.legs.length) throw bad2();
  if (!same8(r.path[0], r.tokenIn) || !same8(r.path[r.path.length - 1], r.tokenOut) || same8(r.tokenIn, r.tokenOut) || same8(r.tokenIn, ETH_PLACEHOLDER6) || same8(r.tokenOut, ETH_PLACEHOLDER6)) throw bad2();
  if (new Set(r.path.map((t) => t.toLowerCase())).size !== r.path.length) throw bad2();
  r.legs.forEach((l, i) => {
    if (!same8(l.from, r.path[i]) || !same8(l.to, r.path[i + 1]) || !same8(l.pool, r.pools[i])) throw bad2();
    if (isAlgebra(r.style) ? l.param !== 0 : !Number.isInteger(l.param) || l.param < 1 || l.param > 8388607) throw bad2();
    if (isIntegral(r.style) && (l.param > (r.deployers?.length ?? 0) || r.legs.length !== 1)) throw bad2();
  });
}
function encodeSwap2(style, legs, recipient, amountIn, amountOutMin, deadline, deployers) {
  const i = routerOf(style);
  if (isIntegral(style)) {
    const deployer = deployers?.[legs[0].param - 1];
    if (legs.length !== 1 || !deployer) throw new Error("CLAMM_ROUTE_INVALID");
    return i.encodeFunctionData("exactInputSingle", [{ tokenIn: legs[0].from, tokenOut: legs[0].to, deployer, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, limitSqrtPrice: 0n }]);
  }
  if (legs.length === 2) return i.encodeFunctionData("exactInput", [{ path: encodeClammPath(style, legs), recipient, deadline, amountIn, amountOutMinimum: amountOutMin }]);
  const [leg] = legs;
  if (isFee(style)) return i.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, fee: leg.param, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]);
  if (style === "ramses") return i.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, tickSpacing: leg.param, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]);
  return i.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, limitSqrtPrice: 0n }]);
}
function assertCalldata8(plan) {
  const r = plan.route, bad2 = () => new Error("CLAMM_CALLDATA_MISMATCH");
  assertLegs2(r);
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  if (!same8(plan.swap.to, r.router) || !same8(plan.swap.to, plan.approval.spender) || !same8(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  const parsed = routerOf(r.style).parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed) throw bad2();
  const p = parsed.args[0];
  if (BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin || !same8(p.recipient, r.recipient) || BigInt(p.deadline) !== BigInt(plan.deadline)) throw bad2();
  if (r.legs.length === 1) {
    if (parsed.name !== "exactInputSingle" || !same8(p.tokenIn, r.path[0]) || !same8(p.tokenOut, r.path[1])) throw bad2();
    if (isFee(r.style) && BigInt(p.fee) !== BigInt(r.legs[0].param)) throw bad2();
    if (r.style === "ramses" && BigInt(p.tickSpacing) !== BigInt(r.legs[0].param)) throw bad2();
    if (isIntegral(r.style) && !same8(p.deployer, r.deployers?.[r.legs[0].param - 1] ?? ZERO8)) throw bad2();
    if (BigInt(isAlgebra(r.style) || isIntegral(r.style) ? p.limitSqrtPrice : p.sqrtPriceLimitX96) !== 0n) throw bad2();
  } else if (parsed.name !== "exactInput" || String(p.path).toLowerCase() !== encodeClammPath(r.style, r.legs)) throw bad2();
}
async function buildClammSwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain8(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CLAMM_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("CLAMM_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("CLAMM_DEADLINE_INVALID");
  const recipient = normalize8(input.recipient), tokenIn = normalize8(input.tokenIn), tokenOut = normalize8(input.tokenOut);
  const router = venue.router.toLowerCase();
  if (recipient === ZERO8 || BigInt(recipient) < 3n || recipient === router) throw new Error("CLAMM_ADDRESS_INVALID");
  const legs = input.legs.map((l) => ({ from: normalize8(l.from), to: normalize8(l.to), param: l.param, pool: normalize8(l.pool) }));
  const path = [legs[0]?.from ?? ZERO8, ...legs.map((l) => l.to)];
  const draft = { venueId: venue.id, rpcs: [...venue.rpcs], style: venue.style, factory: venue.factory.toLowerCase(), quoter: venue.quoter.toLowerCase(), router, ...venue.deployers ? { deployers: venue.deployers.map((d) => d.toLowerCase()) } : {}, pools: legs.map((l) => l.pool), legs, path, tokenIn, tokenOut, amountIn, recipient, slippageBps, block: 0 };
  assertLegs2(draft);
  if (!isAlgebra(venue.style) && legs.some((l) => !venue.params.includes(l.param))) throw new Error("CLAMM_ROUTE_INVALID");
  await assertChain7(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await provePath2(venue, legs, amountIn, readers, block, "CLAMM_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("CLAMM_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: encodeSwap2(venue.style, legs, recipient, amountIn, amountOutMin, deadline, draft.deployers), value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { ...draft, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.clamm-route-quote.v1", base.chainId, venue.style, router, legs.map((l) => [l.pool, l.param]), path, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata8(plan);
  return plan;
}
async function revalidateClammSwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain8(plan.chainId);
  assertCalldata8(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("CLAMM_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, style: r.style, factory: r.factory, quoter: r.quoter, router: r.router, ...r.deployers ? { deployers: r.deployers } : {} };
  await assertChain7(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await provePath2(ref, r.legs, r.amountIn, readers, block, "CLAMM_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("CLAMM_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/psm-route.ts
var PSM_VENUES_SCHEMA = "realdex.psm-venues.v1";
var MAX_VENUES8 = 8;
var WAD = 10n ** 18n;
var HALTED = (1n << 256n) - 1n;
var ZERO9 = "0x0000000000000000000000000000000000000000";
var VENUE_KEYS8 = ["id", "label", "kind", "chainId", "rpcs", "psm", "gem", "dai", "pocket"];
var USDS_KEYS = ["token", "wrapper"];
var address9 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("PSM_VENUES_ADDRESS_INVALID");
  }
};
function parsePsmVenues(input) {
  const exact = (value, keys, optional, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    const names2 = Object.keys(item);
    if (keys.some((key) => !(key in item)) || names2.some((name) => !keys.includes(name) && !optional.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], [], "PSM_VENUES_INVALID");
  if (list.schema !== PSM_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES8) throw new Error("PSM_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS8, ["usds"], "PSM_VENUES_ENTRY_INVALID");
    if (item.kind !== "psm") throw new Error("PSM_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("PSM_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("PSM_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("PSM_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const psm = address9(item.psm), gem = address9(item.gem), dai = address9(item.dai), pocket = address9(item.pocket);
    const addresses = [psm, gem, dai, pocket];
    let usds;
    if ("usds" in item) {
      const u = exact(item.usds, USDS_KEYS, [], "PSM_VENUES_ENTRY_INVALID");
      usds = { token: address9(u.token), wrapper: address9(u.wrapper) };
      addresses.push(usds.token, usds.wrapper);
    }
    if (new Set(addresses).size !== addresses.length || addresses.includes(ZERO9)) throw new Error("PSM_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "psm", chainId: item.chainId, rpcs, psm, gem, dai, pocket, ...usds ? { usds } : {} };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("PSM_VENUES_ENTRY_INVALID");
  return venues2;
}
var PSM = new Interface([
  "function tin() view returns (uint256)",
  "function tout() view returns (uint256)",
  "function gem() view returns (address)",
  "function dai() view returns (address)",
  "function pocket() view returns (address)",
  "function to18ConversionFactor() view returns (uint256)",
  "function sellGem(address usr, uint256 gemAmt) returns (uint256 daiOutWad)",
  "function buyGem(address usr, uint256 gemAmt) returns (uint256 daiInWad)"
]);
var WRAPPER = new Interface([
  "function psm() view returns (address)",
  "function gem() view returns (address)",
  "function usds() view returns (address)",
  "function pocket() view returns (address)",
  "function to18ConversionFactor() view returns (uint256)",
  "function live() view returns (uint256)",
  "function tin() view returns (uint256)",
  "function tout() view returns (uint256)",
  "function sellGem(address usr, uint256 gemAmt) returns (uint256 usdsOutWad)",
  "function buyGem(address usr, uint256 gemAmt) returns (uint256 usdsInWad)"
]);
var ERC204 = new Interface(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function decimals() view returns (uint8)"]);
var same9 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord8 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var word8 = (data) => {
  if (!isWord8(data)) throw new Error("PSM_IDENTITY_MISMATCH");
  return BigInt(data);
};
var wordAddress11 = (data) => {
  if (!isWord8(data)) throw new Error("PSM_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var normalize9 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("PSM_ADDRESS_INVALID");
  }
};
function classify(v, from, to) {
  const gem = v.gem.toLowerCase(), dai = v.dai.toLowerCase();
  if (same9(from, gem) && same9(to, dai)) return { side: "sell", target: v.psm.toLowerCase(), stable: dai };
  if (same9(from, dai) && same9(to, gem)) return { side: "buy", target: v.psm.toLowerCase(), stable: dai };
  if (v.usds) {
    const usds = v.usds.token.toLowerCase();
    if (same9(from, gem) && same9(to, usds)) return { side: "sell", target: v.usds.wrapper.toLowerCase(), stable: usds };
    if (same9(from, usds) && same9(to, gem)) return { side: "buy", target: v.usds.wrapper.toLowerCase(), stable: usds };
  }
  return null;
}
function psmCounterparts(venues2, token2) {
  const t = token2.toLowerCase(), out = /* @__PURE__ */ new Set();
  for (const v of venues2) {
    const stables = [v.dai, ...v.usds ? [v.usds.token] : []].map((x) => x.toLowerCase());
    if (same9(t, v.gem)) stables.forEach((x) => out.add(x));
    else if (stables.includes(t)) out.add(v.gem.toLowerCase());
  }
  return [...out];
}
function psmGuessOut(venues2, tokenIn, tokenOut, amountIn) {
  for (const v of venues2) {
    const k = classify(v, tokenIn, tokenOut);
    if (k) {
      const g = k.side === "sell" ? amountIn * 10n ** 12n : amountIn / 10n ** 12n;
      return g > 0n ? g : null;
    }
  }
  return null;
}
var psmSellOut = (gemAmount, to18, tin) => {
  const gross = gemAmount * to18;
  return gross - (tin > 0n ? gross * tin / WAD : 0n);
};
var psmBuyCost = (gemAmount, to18, tout) => {
  const gross = gemAmount * to18;
  return gross + (tout > 0n ? gross * tout / WAD : 0n);
};
function psmGemForBuy(daiIn, to18, tout) {
  let g = daiIn * WAD / (to18 * (WAD + tout));
  while (g > 0n && psmBuyCost(g, to18, tout) > daiIn) g--;
  while (psmBuyCost(g + 1n, to18, tout) <= daiIn) g++;
  return g;
}
async function assertChain8(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("PSM_CHAIN_MISMATCH");
}
async function proveLeg3(v, leg, amountIn, readers, block) {
  const k = classify(v, leg.from, leg.to);
  if (!k) throw new Error("PSM_ROUTE_INVALID");
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const viaWrapper = !same9(k.target, v.psm);
  const psm = v.psm.toLowerCase();
  const idReads = [
    call(psm, PSM.encodeFunctionData("gem")).then((r) => {
      if (wordAddress11(r) !== v.gem.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH");
    }),
    call(psm, PSM.encodeFunctionData("dai")).then((r) => {
      if (wordAddress11(r) !== v.dai.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH");
    }),
    call(psm, PSM.encodeFunctionData("pocket")).then((r) => {
      if (wordAddress11(r) !== v.pocket.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH");
    })
  ];
  if (viaWrapper) {
    const w = v.usds;
    idReads.push(
      call(w.wrapper, WRAPPER.encodeFunctionData("psm")).then((r) => {
        if (wordAddress11(r) !== psm) throw new Error("PSM_IDENTITY_MISMATCH");
      }),
      call(w.wrapper, WRAPPER.encodeFunctionData("gem")).then((r) => {
        if (wordAddress11(r) !== v.gem.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH");
      }),
      call(w.wrapper, WRAPPER.encodeFunctionData("usds")).then((r) => {
        if (wordAddress11(r) !== w.token.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH");
      }),
      call(w.wrapper, WRAPPER.encodeFunctionData("pocket")).then((r) => {
        if (wordAddress11(r) !== v.pocket.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH");
      }),
      call(w.wrapper, WRAPPER.encodeFunctionData("live")).then((r) => {
        if (word8(r) !== 1n) throw new Error("PSM_HALTED");
      })
    );
  }
  const stableDecimals = call(k.stable, ERC204.encodeFunctionData("decimals"));
  const [to18Raw, gemDecimals, stableDec, tinRaw, toutRaw, wrapperTin, wrapperTout, daiBuffer, pocketGem, pocketAllowance] = await Promise.all([
    call(psm, PSM.encodeFunctionData("to18ConversionFactor")),
    call(v.gem, ERC204.encodeFunctionData("decimals")),
    stableDecimals,
    call(psm, PSM.encodeFunctionData("tin")),
    call(psm, PSM.encodeFunctionData("tout")),
    viaWrapper ? call(v.usds.wrapper, WRAPPER.encodeFunctionData("tin")) : Promise.resolve(null),
    viaWrapper ? call(v.usds.wrapper, WRAPPER.encodeFunctionData("tout")) : Promise.resolve(null),
    call(v.dai, ERC204.encodeFunctionData("balanceOf", [psm])),
    call(v.gem, ERC204.encodeFunctionData("balanceOf", [v.pocket])),
    call(v.gem, ERC204.encodeFunctionData("allowance", [v.pocket, psm])),
    ...idReads
  ]);
  const to18 = word8(to18Raw), gd = word8(gemDecimals);
  if (gd > 18n || to18 !== 10n ** (18n - gd) || word8(stableDec) !== 18n) throw new Error("PSM_IDENTITY_MISMATCH");
  const tin = word8(tinRaw), tout = word8(toutRaw);
  if (wrapperTin !== null && (word8(wrapperTin) !== tin || word8(wrapperTout) !== tout)) throw new Error("PSM_IDENTITY_MISMATCH");
  const rate = k.side === "sell" ? tin : tout;
  if (rate === HALTED) throw new Error("PSM_HALTED");
  if (rate > WAD) throw new Error("PSM_FEE_INVALID");
  if (k.side === "sell") {
    const gemAmount2 = amountIn;
    const out = psmSellOut(gemAmount2, to18, rate);
    if (out <= 0n) throw new Error("PSM_AMOUNT_TOO_SMALL");
    if (word8(daiBuffer) < out) throw new Error("PSM_BUFFER_SHORT");
    return { target: k.target, side: k.side, stable: k.stable, gemAmount: gemAmount2, amountInUsed: gemAmount2, amountOut: out, rate };
  }
  const gemAmount = psmGemForBuy(amountIn, to18, rate);
  if (gemAmount <= 0n) throw new Error("PSM_AMOUNT_TOO_SMALL");
  if (word8(pocketGem) < gemAmount || word8(pocketAllowance) < gemAmount) throw new Error("PSM_BUFFER_SHORT");
  return { target: k.target, side: k.side, stable: k.stable, gemAmount, amountInUsed: psmBuyCost(gemAmount, to18, rate), amountOut: gemAmount, rate };
}
async function quotePsmVenues(venues2, tokenIn, tokenOut, amountIn, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("PSM_AMOUNT_INVALID");
  const a = normalize9(tokenIn), b2 = normalize9(tokenOut);
  if (a === b2) throw new Error("PSM_ROUTE_INVALID");
  const one = async (v) => {
    const k = classify(v, a, b2);
    if (!k) return [];
    try {
      await assertChain8(v, readers);
      const block = await readers.head(v.rpcs);
      const p = await proveLeg3(v, { from: a, to: b2 }, amountIn, readers, block);
      const kind = same9(k.stable, v.dai) ? "dai" : "usds";
      return [{ id: `psm:${v.id}:${p.side}-${kind}`, venueId: v.id, label: v.label, chainId: v.chainId, leg: { from: a, to: b2 }, side: p.side, path: [a, b2], pools: [p.target], fees: [Number(p.rate / 10n ** 12n)], tokenIn: a, tokenOut: b2, amountIn, amountInUsed: p.amountInUsed, amountOut: p.amountOut, hops: 1, best: false }];
    } catch {
      return [];
    }
  };
  return (await Promise.all(venues2.map(one))).flat();
}
function assertExecutionChain9(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
var encodeSwap3 = (side, wrapper, recipient, gemAmount) => {
  const iface = wrapper ? WRAPPER : PSM;
  return iface.encodeFunctionData(side === "sell" ? "sellGem" : "buyGem", [recipient, gemAmount]);
};
function assertCalldata9(plan) {
  const r = plan.route, bad2 = () => new Error("PSM_CALLDATA_MISMATCH");
  const k = classify(r, r.leg.from, r.leg.to);
  if (!k || k.side !== r.side || !same9(k.target, r.target) || !same9(r.tokenIn, r.leg.from) || !same9(r.tokenOut, r.leg.to)) throw bad2();
  if (!same9(plan.swap.to, r.target) || !same9(plan.approval.spender, r.target) || !same9(plan.approval.token, r.tokenIn) || plan.swap.value !== 0n) throw bad2();
  if (plan.approval.amount !== r.amountInUsed || r.amountInUsed > r.amountIn || r.gemAmount <= 0n || r.amountInUsed <= 0n || plan.expectedOut <= 0n || plan.amountOutMin !== plan.expectedOut) throw bad2();
  if (r.side === "sell" ? r.gemAmount !== r.amountInUsed || r.amountInUsed !== r.amountIn : plan.expectedOut !== r.gemAmount) throw bad2();
  const wrapper = !same9(r.target, r.psm);
  const parsed = (wrapper ? WRAPPER : PSM).parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== (r.side === "sell" ? "sellGem" : "buyGem")) throw bad2();
  if (!same9(parsed.args[0], r.recipient) || BigInt(parsed.args[1]) !== r.gemAmount) throw bad2();
}
async function buildPsmSwapPlan(input) {
  const { venue, amountIn, readers } = input;
  assertExecutionChain9(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("PSM_AMOUNT_INVALID");
  const recipient = normalize9(input.recipient);
  const target = (venue.usds ? [venue.psm, venue.usds.wrapper] : [venue.psm]).map((x) => x.toLowerCase());
  if (recipient === ZERO9 || target.includes(recipient) || [venue.pocket, venue.gem, venue.dai, venue.usds?.token ?? ZERO9].some((x) => same9(x, recipient))) throw new Error("PSM_ADDRESS_INVALID");
  const leg = { from: normalize9(input.leg.from), to: normalize9(input.leg.to) };
  const k = classify(venue, leg.from, leg.to);
  if (!k) throw new Error("PSM_ROUTE_INVALID");
  await assertChain8(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveLeg3(venue, leg, amountIn, readers, block);
  const route = { venueId: venue.id, rpcs: [...venue.rpcs], psm: venue.psm.toLowerCase(), gem: venue.gem.toLowerCase(), dai: venue.dai.toLowerCase(), pocket: venue.pocket.toLowerCase(), ...venue.usds ? { usds: { token: venue.usds.token.toLowerCase(), wrapper: venue.usds.wrapper.toLowerCase() } } : {}, leg, side: proof.side, target: proof.target, tokenIn: leg.from, tokenOut: leg.to, amountIn, amountInUsed: proof.amountInUsed, gemAmount: proof.gemAmount, recipient, block };
  const base = {
    chainId: venue.chainId,
    approval: { token: leg.from, spender: proof.target, amount: proof.amountInUsed },
    swap: { to: proof.target, data: encodeSwap3(proof.side, !same9(proof.target, route.psm), recipient, proof.gemAmount), value: 0n },
    amountOutMin: proof.amountOut,
    expectedOut: proof.amountOut,
    route
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.psm-route-quote.v1", base.chainId, proof.target, leg.from, leg.to, proof.side, amountIn.toString(), proof.amountInUsed.toString(), proof.gemAmount.toString(), proof.amountOut.toString(), proof.rate.toString(), recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata9(plan);
  return plan;
}
async function revalidatePsmSwapPlan(plan, readers, _nowSeconds) {
  assertExecutionChain9(plan.chainId);
  assertCalldata9(plan);
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, psm: r.psm, gem: r.gem, dai: r.dai, pocket: r.pocket, ...r.usds ? { usds: r.usds } : {} };
  await assertChain8(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveLeg3(ref, r.leg, r.amountIn, readers, block);
  if (proof.amountOut < plan.amountOutMin || proof.gemAmount !== r.gemAmount || proof.amountInUsed > plan.approval.amount) throw new Error("PSM_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/slipstream-metaquoter.ts
var METAQUOTER = new Interface([
  "function factoryRegistry() view returns (address)",
  "function quoteExactInput(address[] pools, address tokenIn, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList)",
  "function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed)"
]);
var ROUTER_FACTORY = new Interface(["function factory() view returns (address)"]);
var ZERO10 = "0x0000000000000000000000000000000000000000";
var wordAddress12 = (data) => {
  if (typeof data !== "string" || !/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
async function assertMetaquoterLinkage(rpcs, s, readers, block) {
  const [router, registry] = await Promise.all([
    readers.call([...rpcs], s.swapRouter, ROUTER_FACTORY.encodeFunctionData("factory"), block),
    readers.call([...rpcs], s.quoter, METAQUOTER.encodeFunctionData("factoryRegistry"), block)
  ]);
  if (wordAddress12(router) !== s.factory.toLowerCase() || wordAddress12(registry) === ZERO10) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
}
async function metaquoteRoute(rpcs, s, pools, tokenIn, path, amountIn, readers, block) {
  const call = (data) => readers.call([...rpcs], s.quoter, data, block);
  const single = async (pool, from, amount) => BigInt(METAQUOTER.decodeFunctionResult("quoteExactInputSingleV3", await call(METAQUOTER.encodeFunctionData("quoteExactInputSingleV3", [pool, from, amount, 0n])))[0]);
  if (pools.length === 1) return single(pools[0], tokenIn, amountIn);
  const chained = async () => {
    let amount = amountIn;
    for (let i = 0; i < pools.length; i++) {
      amount = await single(pools[i], path[i], amount);
      if (amount <= 0n) throw new Error("SOLIDLY_POOL_NOT_FOUND");
    }
    return amount;
  };
  const [whole, parts] = await Promise.all([
    call(METAQUOTER.encodeFunctionData("quoteExactInput", [[...pools], tokenIn, amountIn])).then((raw) => BigInt(METAQUOTER.decodeFunctionResult("quoteExactInput", raw)[0])),
    chained()
  ]);
  if (whole !== parts) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return whole;
}

// ../engine/solidly-route.ts
var SOLIDLY_VENUES_SCHEMA = "realdex.solidly-venues.v1";
var MAX_VENUES9 = 30;
var MAX_INTERMEDIATES4 = 4;
var MAX_SLIPSTREAMS = 4;
var MAX_TICK_SPACING = 8388607;
var ZERO11 = "0x0000000000000000000000000000000000000000";
var VENUE_KEYS9 = ["id", "label", "kind", "chainId", "rpcs", "factory", "router"];
var SLIPSTREAM_KEYS = ["factory", "quoter", "swapRouter"];
var address10 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("SOLIDLY_VENUES_ADDRESS_INVALID");
  }
};
function parseSolidlyVenues(input) {
  const exact = (value, keys, optional, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    const names2 = Object.keys(item);
    if (keys.some((key) => !(key in item)) || names2.some((name) => !keys.includes(name) && !optional.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], [], "SOLIDLY_VENUES_INVALID");
  if (list.schema !== SOLIDLY_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES9) throw new Error("SOLIDLY_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS9, ["slipstream", "slipstreamMore"], "SOLIDLY_VENUES_ENTRY_INVALID");
    if (item.kind !== "solidly") throw new Error("SOLIDLY_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("SOLIDLY_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const factory = address10(item.factory), router = address10(item.router);
    const addresses = [factory, router];
    const cl = (value2) => {
      const s = exact(value2, SLIPSTREAM_KEYS, ["quoterKind"], "SOLIDLY_VENUES_ENTRY_INVALID");
      if ("quoterKind" in s && s.quoterKind !== "metaquoter") throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
      const spec = { factory: address10(s.factory), quoter: address10(s.quoter), swapRouter: address10(s.swapRouter), ...s.quoterKind ? { quoterKind: "metaquoter" } : {} };
      addresses.push(spec.factory, spec.quoter, spec.swapRouter);
      return spec;
    };
    let slipstream, slipstreamMore;
    if ("slipstream" in item) slipstream = cl(item.slipstream);
    if ("slipstreamMore" in item) {
      if (!slipstream || !Array.isArray(item.slipstreamMore) || item.slipstreamMore.length < 1 || item.slipstreamMore.length > MAX_SLIPSTREAMS) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
      slipstreamMore = item.slipstreamMore.map(cl);
    }
    if (new Set(addresses).size !== addresses.length) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "solidly", chainId: item.chainId, rpcs, factory, router, ...slipstream ? { slipstream } : {}, ...slipstreamMore ? { slipstreamMore } : {} };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
  return venues2;
}
var FACTORY5 = new Interface(["function getPool(address,address,bool) view returns (address)", "function isPool(address) view returns (bool)", "function getFee(address,bool) view returns (uint256)"]);
var POOL5 = new Interface([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function stable() view returns (bool)",
  "function getReserves() view returns (uint256,uint256,uint256)",
  "function getAmountOut(uint256,address) view returns (uint256)"
]);
var ROUTER7 = new Interface([
  "function defaultFactory() view returns (address)",
  "function getAmountsOut(uint256 amountIn, (address from, address to, bool stable, address factory)[] routes) view returns (uint256[] amounts)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, bool stable, address factory)[] routes, address to, uint256 deadline) returns (uint256[] amounts)"
]);
var CL_FACTORY = new Interface(["function getPool(address,address,int24) view returns (address)", "function tickSpacings() view returns (int24[])"]);
var CL_POOL = new Interface([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function factory() view returns (address)",
  "function tickSpacing() view returns (int24)",
  "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)"
]);
var CL_QUOTER = new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)", "function factory() view returns (address)"]);
var CL_ROUTER = new Interface([
  "function factory() view returns (address)",
  "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)"
]);
var same10 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var isWord9 = (data) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
var word9 = (data) => {
  if (!isWord9(data)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return BigInt(data);
};
var wordAddress13 = (data) => {
  if (!isWord9(data)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var wordBool4 = (data) => {
  const v = word9(data);
  if (v > 1n) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return v === 1n;
};
var normalize10 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("SOLIDLY_ADDRESS_INVALID");
  }
};
var isSpacing = (n2) => Number.isInteger(n2) && n2 >= 1 && n2 <= MAX_TICK_SPACING;
var newCtx7 = () => ({ pools: /* @__PURE__ */ new Map(), linkage: /* @__PURE__ */ new Map(), spacings: /* @__PURE__ */ new Map() });
function clSpacings(s, v, readers, block, ctx) {
  const key = `${s.factory}|${block}`;
  let p = ctx.spacings.get(key);
  if (!p) {
    p = readers.call(v.rpcs, s.factory, CL_FACTORY.encodeFunctionData("tickSpacings"), block).then((raw) => CL_FACTORY.decodeFunctionResult("tickSpacings", raw)[0].map(Number));
    ctx.spacings.set(key, p);
  }
  return p;
}
var isCl = (legs) => legs.length >= 1 && legs.every((l) => l.tickSpacing !== void 0);
function encodeSlipstreamPath(legs) {
  if (!isCl(legs) || legs.some((l) => !isSpacing(l.tickSpacing))) throw new Error("SOLIDLY_ROUTE_INVALID");
  return solidityPacked(["address", ...legs.flatMap(() => ["int24", "address"])], [legs[0].from, ...legs.flatMap((l) => [l.tickSpacing, l.to])]);
}
var clSpecs = (v) => v.slipstream ? [v.slipstream, ...v.slipstreamMore ?? []] : [];
var clSpecFor = (v, factory) => clSpecs(v).find((c) => same10(c.factory, factory));
async function assertChain9(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("SOLIDLY_CHAIN_MISMATCH");
}
async function assertClassicLinkage(v, readers, block) {
  const listed = await readers.call(v.rpcs, v.router, ROUTER7.encodeFunctionData("defaultFactory"), block);
  if (wordAddress13(listed) !== v.factory.toLowerCase()) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
}
async function assertClLinkage(v, s, readers, block) {
  if (s.quoterKind === "metaquoter") return assertMetaquoterLinkage(v.rpcs, s, readers, block);
  const [router, quoter] = await Promise.all([s.swapRouter, s.quoter].map((to) => readers.call(v.rpcs, to, CL_ROUTER.encodeFunctionData("factory"), block)));
  if (wordAddress13(router) !== s.factory.toLowerCase() || wordAddress13(quoter) !== s.factory.toLowerCase()) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
}
async function readClassicPool(v, a, b2, stable, readers, block, failure) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  const listed = wordAddress13(await call(v.factory, FACTORY5.encodeFunctionData("getPool", [a, b2, stable])));
  if (listed === ZERO11) throw new Error(failure);
  const [isPool, t0, t1, st, reserves, fee] = await Promise.all([
    call(v.factory, FACTORY5.encodeFunctionData("isPool", [listed])),
    call(listed, POOL5.encodeFunctionData("token0")),
    call(listed, POOL5.encodeFunctionData("token1")),
    call(listed, POOL5.encodeFunctionData("stable")),
    call(listed, POOL5.encodeFunctionData("getReserves")),
    call(v.factory, FACTORY5.encodeFunctionData("getFee", [listed, stable]))
  ]);
  const [lo, hi] = BigInt(a) < BigInt(b2) ? [a, b2] : [b2, a];
  if (!wordBool4(isPool) || wordAddress13(t0) !== lo.toLowerCase() || wordAddress13(t1) !== hi.toLowerCase() || wordBool4(st) !== stable || !/^0x[0-9a-f]{192}$/i.test(reserves)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  if (BigInt("0x" + reserves.slice(2, 66)) <= 0n || BigInt("0x" + reserves.slice(66, 130)) <= 0n) throw new Error(failure);
  const bps = word9(fee);
  if (bps > 10000n) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return { pool: listed, feePips: Number(bps) * 100 };
}
async function readClPool(v, s, a, b2, tickSpacing, readers, block, failure, ctx = newCtx7()) {
  const call = (to, data) => readers.call(v.rpcs, to, data, block);
  let listedSpacings;
  try {
    listedSpacings = await clSpacings(s, v, readers, block, ctx);
  } catch {
    throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  }
  if (!listedSpacings.includes(tickSpacing)) throw new Error(failure);
  const listed = wordAddress13(await call(s.factory, CL_FACTORY.encodeFunctionData("getPool", [a, b2, tickSpacing])));
  if (listed === ZERO11) throw new Error(failure);
  const [t0, t1, factory, spacing, liquidity, fee] = await Promise.all(["token0", "token1", "factory", "tickSpacing", "liquidity", "fee"].map((name) => call(listed, CL_POOL.encodeFunctionData(name))));
  const [lo, hi] = BigInt(a) < BigInt(b2) ? [a, b2] : [b2, a];
  if (wordAddress13(t0) !== lo.toLowerCase() || wordAddress13(t1) !== hi.toLowerCase() || wordAddress13(factory) !== s.factory.toLowerCase() || word9(spacing) !== BigInt(tickSpacing)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  if (word9(liquidity) <= 0n) throw new Error(failure);
  const feePips = Number(word9(fee));
  if (feePips > 1e6) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return { pool: listed, feePips };
}
async function proveRoute3(v, legs, amountIn, readers, block, failure, ctx = newCtx7(), expectedPools) {
  const cl = isCl(legs);
  const spec = cl ? clSpecFor(v, legs[0].factory) : void 0;
  if (cl && !spec) throw new Error("SOLIDLY_ROUTE_INVALID");
  const lk = `${v.chainId}|${v.factory}|${v.router}|${spec ? spec.swapRouter + "|" + spec.quoter : "classic"}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) {
    linked = spec ? assertClLinkage(v, spec, readers, block) : assertClassicLinkage(v, readers, block);
    ctx.linkage.set(lk, linked);
  }
  const reads = legs.map((leg) => {
    const key = `${v.chainId}|${spec ? spec.factory : v.factory}|${leg.from}|${leg.to}|${cl ? "t" + leg.tickSpacing : leg.stable ? "s" : "v"}|${block}`;
    let p = ctx.pools.get(key);
    if (!p) {
      p = spec ? readClPool(v, spec, leg.from, leg.to, leg.tickSpacing, readers, block, failure, ctx) : readClassicPool(v, leg.from, leg.to, leg.stable, readers, block, failure);
      ctx.pools.set(key, p);
    }
    return p;
  });
  const [, ...pools] = await Promise.all([linked, ...reads]);
  if (expectedPools && (expectedPools.length !== pools.length || pools.some((p, i) => !same10(p.pool, expectedPools[i])))) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  let amountOut;
  try {
    if (cl && spec.quoterKind === "metaquoter") {
      amountOut = await metaquoteRoute(v.rpcs, spec, pools.map((p) => p.pool), legs[0].from, [legs[0].from, ...legs.map((l) => l.to)], amountIn, readers, block);
    } else if (cl) {
      const s = spec;
      const single = async (leg, amount) => BigInt(CL_QUOTER.decodeFunctionResult("quoteExactInputSingle", await readers.call(v.rpcs, s.quoter, CL_QUOTER.encodeFunctionData("quoteExactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, amountIn: amount, tickSpacing: leg.tickSpacing, sqrtPriceLimitX96: 0n }]), block))[0]);
      if (legs.length === 1) amountOut = await single(legs[0], amountIn);
      else {
        const chained = async () => {
          let amount = amountIn;
          for (const leg of legs) {
            amount = await single(leg, amount);
            if (amount <= 0n) throw new Error(failure);
          }
          return amount;
        };
        const [whole, parts] = await Promise.all([
          readers.call(v.rpcs, s.quoter, CL_QUOTER.encodeFunctionData("quoteExactInput", [encodeSlipstreamPath(legs), amountIn]), block).then((raw) => BigInt(CL_QUOTER.decodeFunctionResult("quoteExactInput", raw)[0])),
          chained()
        ]);
        if (whole !== parts) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
        amountOut = whole;
      }
    } else {
      let amount = amountIn;
      for (let i = 0; i < legs.length; i++) {
        amount = word9(await readers.call(v.rpcs, pools[i].pool, POOL5.encodeFunctionData("getAmountOut", [amount, legs[i].from]), block));
        if (amount <= 0n) throw new Error(failure);
      }
      const raw = await readers.call(v.rpcs, v.router, ROUTER7.encodeFunctionData("getAmountsOut", [amountIn, legs.map((l) => ({ from: l.from, to: l.to, stable: l.stable, factory: l.factory }))]), block);
      const amounts = ROUTER7.decodeFunctionResult("getAmountsOut", raw)[0].map(BigInt);
      if (amounts.length !== legs.length + 1 || amounts[0] !== amountIn || amounts[amounts.length - 1] !== amount) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
      amountOut = amount;
    }
  } catch (reason) {
    if (reason instanceof Error && (reason.message === failure || reason.message === "SOLIDLY_IDENTITY_MISMATCH")) throw reason;
    throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  }
  if (amountOut <= 0n) throw new Error(failure);
  return { pools: pools.map((p) => p.pool), amountOut, feePips: pools.map((p) => p.feePips) };
}
async function quoteSolidlyRoute(v, legs, amount, readers) {
  await assertChain9(v, readers);
  return proveRoute3(v, legs, amount, readers, await readers.head(v.rpcs), "SOLIDLY_POOL_NOT_FOUND");
}
async function quoteVenue2(v, a, b2, amountIn, intermediates, readers) {
  await assertChain9(v, readers);
  const block = await readers.head(v.rpcs);
  const ctx = newCtx7();
  const classicLeg = (from, to, stable) => ({ from, to, stable, factory: v.factory });
  const quote = async (legs, amount) => {
    try {
      return { legs, ...await proveRoute3(v, legs, amount, readers, block, "SOLIDLY_POOL_NOT_FOUND", ctx) };
    } catch {
      return null;
    }
  };
  const bestLeg = async (from, to, amount) => {
    const tries = (await Promise.all([false, true].map((stable) => quote([classicLeg(from, to, stable)], amount)))).filter((q) => q !== null);
    return tries.sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1)[0] ?? null;
  };
  const out = [];
  const push = (q) => {
    const path = [q.legs[0].from, ...q.legs.map((l) => l.to)];
    const tag = q.legs.map((l) => l.tickSpacing !== void 0 ? "cl" + l.tickSpacing + (v.slipstream && !same10(l.factory, v.slipstream.factory) ? "#" + l.factory.slice(2, 8) : "") : l.stable ? "s" : "v").join("-");
    out.push({ id: `solidly:${v.id}:${tag}${q.legs.length === 2 ? "@" + path[1].slice(2, 8) : ""}`, venueId: v.id, label: v.label, chainId: v.chainId, legs: q.legs, path, pools: q.pools, fees: q.feePips, tokenIn: a, tokenOut: b2, amountIn, amountOut: q.amountOut, hops: q.legs.length === 1 ? 1 : 2, best: false });
  };
  const twoHop = async (x) => {
    if (x === a || x === b2) return null;
    const first = await bestLeg(a, x, amountIn);
    if (!first) return null;
    const second = await bestLeg(x, b2, first.amountOut);
    if (!second) return null;
    return quote([first.legs[0], second.legs[0]], amountIn);
  };
  const concentrated = async () => {
    const one = async (c) => {
      let spacings = [];
      try {
        spacings = (await clSpacings(c, v, readers, block, ctx)).filter(isSpacing).slice(0, 12);
      } catch {
        spacings = [];
      }
      if (!spacings.length) return [];
      const leg = (from, to, tickSpacing) => ({ from, to, stable: false, factory: c.factory, tickSpacing });
      const bestClLeg = async (from, to, amount) => {
        const tries = (await Promise.all(spacings.map((ts) => quote([leg(from, to, ts)], amount)))).filter((q) => q !== null);
        return tries.sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1)[0] ?? null;
      };
      const clTwoHop = async (x) => {
        if (x === a || x === b2) return null;
        const first = await bestClLeg(a, x, amountIn);
        if (!first) return null;
        const second = await bestClLeg(x, b2, first.amountOut);
        if (!second) return null;
        return quote([first.legs[0], second.legs[0]], amountIn);
      };
      const [direct2, hops2] = await Promise.all([
        Promise.all(spacings.map((ts) => quote([leg(a, b2, ts)], amountIn))),
        Promise.all(intermediates.slice(0, MAX_INTERMEDIATES4).map(clTwoHop))
      ]);
      return [...direct2, ...hops2];
    };
    return (await Promise.all(clSpecs(v).map(one))).flat();
  };
  const [direct, hops, cl] = await Promise.all([
    Promise.all([false, true].map((stable) => quote([classicLeg(a, b2, stable)], amountIn))),
    Promise.all(intermediates.slice(0, MAX_INTERMEDIATES4).map(twoHop)),
    concentrated()
  ]);
  for (const q of direct) if (q) push(q);
  for (const q of hops) if (q) push(q);
  for (const q of cl) if (q) push(q);
  return out;
}
async function quoteSolidlyVenues(venues2, tokenIn, tokenOut, amountIn, intermediates, readers) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("SOLIDLY_AMOUNT_INVALID");
  const a = normalize10(tokenIn), b2 = normalize10(tokenOut);
  if (a === b2) throw new Error("SOLIDLY_ROUTE_INVALID");
  const mids = intermediates.map(normalize10).filter((x) => x !== a && x !== b2);
  return (await Promise.all(venues2.map((v) => quoteVenue2(v, a, b2, amountIn, mids, readers).catch(() => [])))).flat();
}
function assertExecutionChain10(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
var routeStruct = (l) => ({ from: l.from, to: l.to, stable: l.stable, factory: l.factory });
function encodeSwap4(legs, recipient, amountIn, amountOutMin, deadline) {
  if (isCl(legs)) {
    if (legs.length > 1) return CL_ROUTER.encodeFunctionData("exactInput", [{ path: encodeSlipstreamPath(legs), recipient, deadline, amountIn, amountOutMinimum: amountOutMin }]);
    const l = legs[0];
    return CL_ROUTER.encodeFunctionData("exactInputSingle", [{ tokenIn: l.from, tokenOut: l.to, tickSpacing: l.tickSpacing, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]);
  }
  return ROUTER7.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, legs.map(routeStruct), recipient, deadline]);
}
function assertRouteShape2(legs, factory, slipstreams, tokenIn, tokenOut) {
  const bad2 = () => new Error("SOLIDLY_CALLDATA_MISMATCH");
  if (legs.length < 1 || legs.length > 2) throw bad2();
  const path = [legs[0].from, ...legs.map((l) => l.to)];
  if (new Set(path.map((t) => t.toLowerCase())).size !== path.length) throw bad2();
  legs.forEach((l, i) => {
    if (i > 0 && !same10(l.from, legs[i - 1].to)) throw bad2();
  });
  if (!same10(path[0], tokenIn) || !same10(path[path.length - 1], tokenOut)) throw bad2();
  if (legs.some((l) => l.tickSpacing !== void 0)) {
    if (legs.some((l) => !isSpacing(l.tickSpacing) || l.stable || !same10(l.factory, legs[0].factory)) || !slipstreams.some((c) => same10(legs[0].factory, c.factory))) throw bad2();
  } else if (legs.some((l) => !same10(l.factory, factory))) throw bad2();
}
function assertCalldata10(plan) {
  const r = plan.route, bad2 = () => new Error("SOLIDLY_CALLDATA_MISMATCH");
  assertRouteShape2(r.legs, r.factory, r.slipstream ? [r.slipstream] : [], r.tokenIn, r.tokenOut);
  if (r.pools.length !== r.legs.length || r.path.length !== r.legs.length + 1 || r.path.some((t, i) => !same10(t, i === 0 ? r.legs[0].from : r.legs[i - 1].to))) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  const cl = isCl(r.legs);
  const target = cl ? r.slipstream.swapRouter : r.router;
  if (!same10(plan.swap.to, target) || !same10(plan.swap.to, plan.approval.spender) || !same10(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  if (cl && r.legs.length > 1) {
    const parsed2 = CL_ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
    if (!parsed2 || parsed2.name !== "exactInput") throw bad2();
    const p = parsed2.args[0];
    if (String(p.path).toLowerCase() !== encodeSlipstreamPath(r.legs).toLowerCase() || !same10(p.recipient, r.recipient) || BigInt(p.deadline) !== BigInt(plan.deadline) || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin) throw bad2();
    return;
  }
  if (cl) {
    const parsed2 = CL_ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
    if (!parsed2 || parsed2.name !== "exactInputSingle") throw bad2();
    const p = parsed2.args[0], l = r.legs[0];
    if (!same10(p.tokenIn, l.from) || !same10(p.tokenOut, l.to) || BigInt(p.tickSpacing) !== BigInt(l.tickSpacing) || !same10(p.recipient, r.recipient) || BigInt(p.deadline) !== BigInt(plan.deadline) || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin || BigInt(p.sqrtPriceLimitX96) !== 0n) throw bad2();
    return;
  }
  const parsed = ROUTER7.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw bad2();
  const [amountIn, amountOutMin, routes, to, deadline] = parsed.args;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline) || !same10(to, r.recipient) || routes.length !== r.legs.length) throw bad2();
  routes.forEach((q, i) => {
    const l = r.legs[i];
    if (!same10(q.from, l.from) || !same10(q.to, l.to) || q.stable !== l.stable || !same10(q.factory, l.factory)) throw bad2();
  });
}
async function buildSolidlySwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain10(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("SOLIDLY_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("SOLIDLY_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("SOLIDLY_DEADLINE_INVALID");
  const recipient = normalize10(input.recipient);
  const router = venue.router.toLowerCase(), clRouters = clSpecs(venue).map((c) => c.swapRouter.toLowerCase());
  if (recipient === ZERO11 || recipient === router || clRouters.includes(recipient)) throw new Error("SOLIDLY_ADDRESS_INVALID");
  const legs = input.routes.map((l) => ({ from: normalize10(l.from), to: normalize10(l.to), stable: l.stable === true, factory: normalize10(l.factory), ...l.tickSpacing !== void 0 ? { tickSpacing: l.tickSpacing } : {} }));
  if (legs.length < 1) throw new Error("SOLIDLY_ROUTE_INVALID");
  try {
    assertRouteShape2(legs, venue.factory, clSpecs(venue), legs[0].from, legs[legs.length - 1].to);
  } catch {
    throw new Error("SOLIDLY_ROUTE_INVALID");
  }
  await assertChain9(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveRoute3(venue, legs, amountIn, readers, block, "SOLIDLY_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("SOLIDLY_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const cl = isCl(legs);
  const spec = cl ? clSpecFor(venue, legs[0].factory) : venue.slipstream;
  const target = cl ? spec.swapRouter.toLowerCase() : router;
  const path = [legs[0].from, ...legs.map((l) => l.to)];
  const base = {
    chainId: venue.chainId,
    approval: { token: path[0], spender: target, amount: amountIn },
    swap: { to: target, data: encodeSwap4(legs, recipient, amountIn, amountOutMin, deadline), value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], factory: venue.factory.toLowerCase(), router, ...spec ? { slipstream: { factory: spec.factory.toLowerCase(), quoter: spec.quoter.toLowerCase(), swapRouter: spec.swapRouter.toLowerCase(), ...spec.quoterKind ? { quoterKind: spec.quoterKind } : {} } } : {}, pools: proof.pools, legs, path, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.solidly-route-quote.v1", base.chainId, target, base.route.factory, proof.pools, legs.map((l) => [l.from, l.to, l.stable, l.factory, l.tickSpacing ?? null]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata10(plan);
  return plan;
}
async function revalidateSolidlySwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain10(plan.chainId);
  assertCalldata10(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("SOLIDLY_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, router: r.router, slipstream: r.slipstream };
  await assertChain9(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveRoute3(ref, r.legs, r.amountIn, readers, block, "SOLIDLY_IDENTITY_MISMATCH", newCtx7(), r.pools);
  if (proof.amountOut < plan.amountOutMin) throw new Error("SOLIDLY_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ../engine/v3-route.ts
var V3_VENUES_SCHEMA = "realdex.v3-venues.v1";
var MAX_VENUES10 = 30;
var MAX_INTERMEDIATES5 = 4;
var ZERO12 = "0x0000000000000000000000000000000000000000";
var VENUE_KEYS10 = ["id", "label", "kind", "chainId", "rpcs", "factory", "quoterV2", "swapRouter02", "feeTiers"];
var address11 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("V3_VENUES_ADDRESS_INVALID");
  }
};
function parseV3Venues(input) {
  const exact = (value, keys, code) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value;
    if (Object.keys(item).length !== keys.length || keys.some((key) => !(key in item))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "V3_VENUES_INVALID");
  if (list.schema !== V3_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES10) throw new Error("V3_VENUES_INVALID");
  const venues2 = list.venues.map((value) => {
    const item = exact(value, VENUE_KEYS10, "V3_VENUES_ENTRY_INVALID");
    if (item.kind !== "uniswap-v3") throw new Error("V3_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("V3_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || item.chainId <= 0) throw new Error("V3_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some((url) => typeof url !== "string")) throw new Error("V3_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs);
    const tiers = item.feeTiers;
    if (!Array.isArray(tiers) || tiers.length < 1 || tiers.length > 8 || tiers.some((t) => !Number.isInteger(t) || t < 1 || t > 1e5) || new Set(tiers).size !== tiers.length) throw new Error("V3_VENUES_ENTRY_INVALID");
    const factory = address11(item.factory), quoterV2 = address11(item.quoterV2), swapRouter02 = address11(item.swapRouter02);
    if ((/* @__PURE__ */ new Set([factory, quoterV2, swapRouter02])).size !== 3) throw new Error("V3_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "uniswap-v3", chainId: item.chainId, rpcs, factory, quoterV2, swapRouter02, feeTiers: [...tiers] };
  });
  if (new Set(venues2.map((v) => v.id)).size !== venues2.length) throw new Error("V3_VENUES_ENTRY_INVALID");
  return venues2;
}
var FACTORY6 = new Interface(["function getPool(address,address,uint24) view returns (address)"]);
var POOL6 = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function fee() view returns (uint24)", "function liquidity() view returns (uint128)"]);
var QUOTER3 = new Interface([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)"
]);
var ROUTER8 = new Interface([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
  "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)"
]);
var FACTORY_GETTER = "0xc45a0155";
var same11 = (a, b2) => a.toLowerCase() === b2.toLowerCase();
var word10 = (data, index) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
var wordAddress14 = (data) => {
  if (!/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("V3_IDENTITY_MISMATCH");
  return ("0x" + data.slice(-40)).toLowerCase();
};
var normalize11 = (value) => {
  try {
    if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("V3_ADDRESS_INVALID");
  }
};
var isFee2 = (fee) => Number.isInteger(fee) && fee >= 1 && fee <= 16777215;
function encodeV3Path(tokens, fees) {
  if (tokens.length < 2 || tokens.length > 3 || fees.length !== tokens.length - 1 || !fees.every(isFee2)) throw new Error("V3_ROUTE_INVALID");
  const types = [], values = [];
  tokens.forEach((t, i) => {
    types.push("address");
    values.push(normalize11(t));
    if (i < fees.length) {
      types.push("uint24");
      values.push(fees[i]);
    }
  });
  return solidityPacked(types, values).toLowerCase();
}
function decodeV3Path(path) {
  const bytes2 = (path.length - 2) / 2;
  if (!/^0x([0-9a-f]{2})*$/i.test(path) || bytes2 !== 43 && bytes2 !== 66) throw new Error("V3_ROUTE_INVALID");
  const hex2 = path.slice(2).toLowerCase(), tokens = [], fees = [];
  for (let i = 0; i < hex2.length; ) {
    tokens.push("0x" + hex2.slice(i, i + 40));
    i += 40;
    if (i < hex2.length) {
      fees.push(parseInt(hex2.slice(i, i + 6), 16));
      i += 6;
    }
  }
  return { tokens, fees };
}
var newCtx8 = () => ({ pools: /* @__PURE__ */ new Map(), linkage: /* @__PURE__ */ new Map() });
async function assertChain10(v, readers) {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("V3_CHAIN_MISMATCH");
}
async function assertLinkage6(v, readers, block) {
  const [router, quoter] = await Promise.all([readers.call(v.rpcs, v.swapRouter02, FACTORY_GETTER, block), readers.call(v.rpcs, v.quoterV2, FACTORY_GETTER, block)]);
  if (wordAddress14(router) !== v.factory.toLowerCase() || wordAddress14(quoter) !== v.factory.toLowerCase()) throw new Error("V3_IDENTITY_MISMATCH");
}
async function readPool(v, a, b2, fee, readers, block, failure) {
  const listed = wordAddress14(await readers.call(v.rpcs, v.factory, FACTORY6.encodeFunctionData("getPool", [a, b2, fee]), block));
  if (listed === ZERO12) throw new Error(failure);
  const [t0, t1, f, l] = await Promise.all(["token0", "token1", "fee", "liquidity"].map((name) => readers.call(v.rpcs, listed, POOL6.encodeFunctionData(name), block)));
  const [lo, hi] = BigInt(a) < BigInt(b2) ? [a, b2] : [b2, a];
  if (wordAddress14(t0) !== lo.toLowerCase() || wordAddress14(t1) !== hi.toLowerCase() || !/^0x[0-9a-f]{64}$/i.test(f) || word10(f, 0) !== BigInt(fee) || !/^0x[0-9a-f]{64}$/i.test(l)) throw new Error("V3_IDENTITY_MISMATCH");
  const liquidity = word10(l, 0);
  if (liquidity <= 0n) throw new Error(failure);
  return { pool: listed, liquidity };
}
async function proveV3Path(v, tokens, fees, amountIn, readers, block, failure, ctx = newCtx8(), expectedPools) {
  const lk = `${v.chainId}|${v.factory}|${v.swapRouter02}|${v.quoterV2}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) {
    linked = assertLinkage6(v, readers, block);
    ctx.linkage.set(lk, linked);
  }
  const reads = fees.map((fee, i) => {
    const key = `${v.chainId}|${v.factory}|${tokens[i]}|${tokens[i + 1]}|${fee}|${block}`;
    let p = ctx.pools.get(key);
    if (!p) {
      p = readPool(v, tokens[i], tokens[i + 1], fee, readers, block, failure);
      ctx.pools.set(key, p);
    }
    return p;
  });
  const [, ...pools] = await Promise.all([linked, ...reads]);
  if (expectedPools && (expectedPools.length !== pools.length || pools.some((p, i) => !same11(p.pool, expectedPools[i])))) throw new Error("V3_IDENTITY_MISMATCH");
  const data = fees.length === 1 ? QUOTER3.encodeFunctionData("quoteExactInputSingle", [{ tokenIn: tokens[0], tokenOut: tokens[1], amountIn, fee: fees[0], sqrtPriceLimitX96: 0n }]) : QUOTER3.encodeFunctionData("quoteExactInput", [encodeV3Path(tokens, fees), amountIn]);
  const raw = await readers.call(v.rpcs, v.quoterV2, data, block);
  let amountOut, gasEstimate;
  try {
    const decoded = QUOTER3.decodeFunctionResult(fees.length === 1 ? "quoteExactInputSingle" : "quoteExactInput", raw);
    amountOut = BigInt(decoded[0]);
    gasEstimate = BigInt(decoded[3]);
  } catch {
    throw new Error("V3_IDENTITY_MISMATCH");
  }
  if (amountOut <= 0n) throw new Error(failure);
  return { pools: pools.map((p) => p.pool), amountOut, gasEstimate };
}
async function quoteV3Path(v, tokens, fees, amount, readers) {
  await assertChain10(v, readers);
  return proveV3Path(v, tokens, fees, amount, readers, await readers.head(v.rpcs), "V3_POOL_NOT_FOUND");
}
var SPLIT_CHUNKS = 10n;
var SPLIT_MAX_LEGS = 3;
var SPLIT_MAX_QUOTES = 40;
var QUOTE_AHEAD = 2n;
var SPLIT_TRIGGER_BPS = 5n;
var SPLIT_MIN_GAIN_BPS = 1n;
var legKey = (tokens, fees) => tokens.length === 2 ? String(fees[0]) : `${fees[0]}-${fees[1]}@${tokens[1].slice(2, 8)}`;
async function searchSplit(v, a, b2, amountIn, singles, quoteAt, seen) {
  if (singles.length < 2) return null;
  const chunk = amountIn / SPLIT_CHUNKS;
  if (chunk <= 0n) return null;
  const ranked = [...singles].sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1);
  const best = ranked[0];
  const legs = [];
  const used = /* @__PURE__ */ new Set();
  for (const c of ranked) {
    if (legs.length >= SPLIT_MAX_LEGS) break;
    if (c.pools.some((p) => used.has(p.toLowerCase()))) continue;
    legs.push(c);
    c.pools.forEach((p) => used.add(p.toLowerCase()));
  }
  if (legs.length < 2) return null;
  let calls = 0;
  const memo = /* @__PURE__ */ new Map();
  const counted = /* @__PURE__ */ new Set();
  const get = (leg, amount) => {
    const key = `${legKey(leg.tokens, leg.fees)}|${amount}`;
    let p = memo.get(key);
    if (!p) {
      p = quoteAt(leg.tokens, leg.fees, amount);
      p.catch(() => void 0);
      memo.set(key, p);
    }
    return p;
  };
  const q = (leg, amount) => {
    const key = `${legKey(leg.tokens, leg.fees)}|${amount}`;
    if (!counted.has(key)) {
      if (++calls > SPLIT_MAX_QUOTES) throw new Error("V3_SPLIT_BUDGET");
      counted.add(key);
    }
    return get(leg, amount);
  };
  try {
    const head = await q(best, chunk);
    if (head && seen && head.amountOut > 0n) {
      const gap = head.amountOut * amountIn - best.amountOut * chunk;
      seen.impactBps = gap <= 0n ? 0 : Number(gap * 10000n / (head.amountOut * amountIn));
    }
    if (!head || best.amountOut * chunk * 10000n >= head.amountOut * amountIn * (10000n - SPLIT_TRIGGER_BPS)) return null;
    const alloc = legs.map(() => 0n), outs = legs.map(() => 0n), gas = legs.map(() => 0n), pools = legs.map((l) => l.pools);
    const sizeAt = (k) => k === SPLIT_CHUNKS - 1n ? amountIn - chunk * (SPLIT_CHUNKS - 1n) : chunk;
    let lead = 0;
    for (let k = 0n; k < SPLIT_CHUNKS; k++) {
      const size = sizeAt(k);
      for (let j = 1n, ahead = alloc[lead] + size; j <= QUOTE_AHEAD && k + j < SPLIT_CHUNKS; j++) {
        ahead += sizeAt(k + j);
        void get(legs[lead], ahead);
      }
      const tries = await Promise.all(legs.map(async (leg, i) => {
        const r = await q(leg, alloc[i] + size);
        return r ? { i, r } : null;
      }));
      let pick = null, pickGain = 0n;
      for (const t of tries) {
        if (!t) continue;
        const gain = t.r.amountOut - outs[t.i];
        if (gain > 0n && (pick === null || gain > pickGain)) {
          pick = t;
          pickGain = gain;
        }
      }
      if (!pick) return null;
      alloc[pick.i] += size;
      outs[pick.i] = pick.r.amountOut;
      gas[pick.i] = pick.r.gasEstimate;
      pools[pick.i] = pick.r.pools;
      lead = pick.i;
    }
    const total = outs.reduce((s, x) => s + x, 0n);
    if ((total - best.amountOut) * 10000n <= best.amountOut * SPLIT_MIN_GAIN_BPS) return null;
    const chosen = legs.map((leg, i) => ({ leg, i })).filter(({ i }) => alloc[i] > 0n);
    if (chosen.length < 2) return null;
    const split2 = chosen.map(({ leg, i }) => ({ id: legKey(leg.tokens, leg.fees), path: [...leg.tokens], fees: [...leg.fees], pools: [...pools[i]], amountIn: alloc[i], amountOut: outs[i], gasEstimate: gas[i] }));
    split2.sort((x, y) => x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
    return {
      id: `v3split:${v.id}:${split2.map((l) => l.id).join("+")}`,
      venueId: v.id,
      label: v.label,
      chainId: v.chainId,
      legs: split2,
      tokenIn: a,
      tokenOut: b2,
      amountIn,
      amountOut: split2.reduce((s, l) => s + l.amountOut, 0n),
      gasEstimate: split2.reduce((s, l) => s + l.gasEstimate, 0n),
      hops: split2.some((l) => l.path.length === 3) ? 2 : 1,
      best: false
    };
  } catch {
    return null;
  }
}
async function quoteVenue3(v, a, b2, amountIn, intermediates, readers) {
  await assertChain10(v, readers);
  const block = await readers.head(v.rpcs);
  const ctx = newCtx8();
  const quote = async (tokens, fees, amount) => {
    try {
      return { ...await proveV3Path(v, tokens, fees, amount, readers, block, "V3_POOL_NOT_FOUND", ctx), tokens, fees };
    } catch {
      return null;
    }
  };
  const bestTier = async (from, to, amount) => {
    const tries = (await Promise.all(v.feeTiers.map((fee) => quote([from, to], [fee], amount)))).filter((q) => q !== null);
    return tries.sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1)[0] ?? null;
  };
  const out = [];
  const proven = [];
  const push = (q) => {
    proven.push(q);
    out.push({
      id: `v3:${v.id}:${legKey(q.tokens, q.fees)}`,
      venueId: v.id,
      label: v.label,
      chainId: v.chainId,
      path: q.tokens,
      fees: q.fees,
      pools: q.pools,
      tokenIn: a,
      tokenOut: b2,
      amountIn,
      amountOut: q.amountOut,
      gasEstimate: q.gasEstimate,
      hops: q.tokens.length === 2 ? 1 : 2,
      best: false
    });
  };
  const twoHop = async (x) => {
    if (x === a || x === b2) return null;
    const first = await bestTier(a, x, amountIn);
    if (!first) return null;
    const second = await bestTier(x, b2, first.amountOut);
    if (!second) return null;
    return quote([a, x, b2], [first.fees[0], second.fees[0]], amountIn);
  };
  const [direct, hops] = await Promise.all([
    Promise.all(v.feeTiers.map((fee) => quote([a, b2], [fee], amountIn))),
    Promise.all(intermediates.slice(0, MAX_INTERMEDIATES5).map(twoHop))
  ]);
  for (const q of direct) if (q) push(q);
  for (const q of hops) if (q) push(q);
  const seen = {};
  const split2 = await searchSplit(v, a, b2, amountIn, proven, quote, seen);
  const hide = (o, v2) => Object.defineProperty(o, "impactBps", { value: v2, enumerable: false, writable: true, configurable: true });
  if (seen.impactBps !== void 0) {
    for (const r of out) hide(r, seen.impactBps);
    if (split2) hide(split2, seen.impactBps);
  }
  return { routes: out, split: split2 };
}
function assertExecutionChain11(chainId) {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}
function encodeInner(path, fees, recipient, amountIn, amountOutMin) {
  return fees.length === 1 ? ROUTER8.encodeFunctionData("exactInputSingle", [{ tokenIn: path[0], tokenOut: path[1], fee: fees[0], recipient, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]) : ROUTER8.encodeFunctionData("exactInput", [{ path: encodeV3Path(path, fees), recipient, amountIn, amountOutMinimum: amountOutMin }]);
}
function encodeSwap5(path, fees, recipient, amountIn, amountOutMin, deadline) {
  return ROUTER8.encodeFunctionData("multicall", [deadline, [encodeInner(path, fees, recipient, amountIn, amountOutMin)]]);
}
function assertCalldata11(plan) {
  const r = plan.route, bad2 = () => new Error("V3_CALLDATA_MISMATCH");
  if (r.path.length < 2 || r.path.length > 3 || r.fees.length !== r.path.length - 1 || r.pools.length !== r.fees.length || !r.fees.every(isFee2)) throw bad2();
  if (new Set(r.path.map((t) => t.toLowerCase())).size !== r.path.length) throw bad2();
  if (!same11(plan.swap.to, r.swapRouter02) || !same11(plan.swap.to, plan.approval.spender) || !same11(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad2();
  if (!same11(r.path[0], r.tokenIn) || !same11(r.path[r.path.length - 1], r.tokenOut)) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  const outer = ROUTER8.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!outer || outer.name !== "multicall" || BigInt(outer.args[0]) !== BigInt(plan.deadline) || outer.args[1].length !== 1) throw bad2();
  const inner = ROUTER8.parseTransaction({ data: outer.args[1][0], value: 0n });
  if (!inner) throw bad2();
  const p = inner.args[0];
  if (r.fees.length === 1) {
    if (inner.name !== "exactInputSingle" || !same11(p.tokenIn, r.path[0]) || !same11(p.tokenOut, r.path[1]) || BigInt(p.fee) !== BigInt(r.fees[0]) || !same11(p.recipient, r.recipient) || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin || BigInt(p.sqrtPriceLimitX96) !== 0n) throw bad2();
  } else {
    if (inner.name !== "exactInput" || String(p.path).toLowerCase() !== encodeV3Path(r.path, r.fees) || !same11(p.recipient, r.recipient) || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin) throw bad2();
  }
}
async function buildV3SwapPlan(input) {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain11(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V3_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V3_DEADLINE_INVALID");
  const recipient = normalize11(input.recipient);
  if (recipient === ZERO12 || BigInt(recipient) < 3n || recipient === venue.swapRouter02.toLowerCase()) throw new Error("V3_ADDRESS_INVALID");
  const path = input.path.map(normalize11), fees = [...input.fees];
  if (path.length < 2 || path.length > 3 || fees.length !== path.length - 1 || new Set(path).size !== path.length || !fees.every((f) => venue.feeTiers.includes(f))) throw new Error("V3_ROUTE_INVALID");
  await assertChain10(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveV3Path(venue, path, fees, amountIn, readers, block, "V3_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = expectedOut * BigInt(1e4 - slippageBps) / 10000n;
  if (amountOutMin <= 0n) throw new Error("V3_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const router = venue.swapRouter02.toLowerCase();
  const data = encodeSwap5(path, fees, recipient, amountIn, amountOutMin, deadline);
  const base = {
    chainId: venue.chainId,
    approval: { token: path[0], spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], factory: venue.factory.toLowerCase(), quoterV2: venue.quoterV2.toLowerCase(), swapRouter02: router, pools: proof.pools, path, fees, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v3-route-quote.v1", base.chainId, router, base.route.factory, base.route.quoterV2, proof.pools, path, fees, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertCalldata11(plan);
  return plan;
}
async function revalidateV3SwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain11(plan.chainId);
  assertCalldata11(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("V3_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, quoterV2: r.quoterV2, swapRouter02: r.swapRouter02 };
  await assertChain10(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveV3Path(ref, r.path, r.fees, r.amountIn, readers, block, "V3_IDENTITY_MISMATCH", newCtx8(), r.pools);
  if (proof.amountOut < plan.amountOutMin) throw new Error("V3_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
var sumOf = (values) => values.reduce((s, x) => s + x, 0n);
function assertSplitCalldata(plan) {
  const r = plan.route, bad2 = () => new Error("V3_CALLDATA_MISMATCH");
  if (r.legs.length < 2 || r.legs.length > SPLIT_MAX_LEGS) throw bad2();
  const seen = /* @__PURE__ */ new Set(), flat = [];
  for (const leg of r.legs) {
    if (leg.path.length < 2 || leg.path.length > 3 || leg.fees.length !== leg.path.length - 1 || leg.pools.length !== leg.fees.length || !leg.fees.every(isFee2)) throw bad2();
    if (new Set(leg.path.map((t) => t.toLowerCase())).size !== leg.path.length) throw bad2();
    if (!same11(leg.path[0], r.tokenIn) || !same11(leg.path[leg.path.length - 1], r.tokenOut)) throw bad2();
    if (typeof leg.amountIn !== "bigint" || leg.amountIn <= 0n || leg.amountOutMin <= 0n || leg.expectedOut < leg.amountOutMin) throw bad2();
    for (const p of leg.pools) {
      const k = p.toLowerCase();
      if (seen.has(k)) throw bad2();
      seen.add(k);
      flat.push(k);
    }
  }
  if (r.pools.length !== flat.length || r.pools.some((p, i) => p.toLowerCase() !== flat[i])) throw bad2();
  const total = sumOf(r.legs.map((l) => l.amountIn));
  if (total !== r.amountIn || plan.approval.amount !== total || sumOf(r.legs.map((l) => l.amountOutMin)) !== plan.amountOutMin || sumOf(r.legs.map((l) => l.expectedOut)) !== plan.expectedOut) throw bad2();
  if (!same11(plan.swap.to, r.swapRouter02) || !same11(plan.swap.to, plan.approval.spender) || !same11(plan.approval.token, r.tokenIn) || plan.swap.value !== 0n) throw bad2();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad2();
  const outer = ROUTER8.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!outer || outer.name !== "multicall" || BigInt(outer.args[0]) !== BigInt(plan.deadline) || outer.args[1].length !== r.legs.length) throw bad2();
  r.legs.forEach((leg, i) => {
    const inner = ROUTER8.parseTransaction({ data: outer.args[1][i], value: 0n });
    if (!inner) throw bad2();
    const p = inner.args[0];
    if (leg.fees.length === 1) {
      if (inner.name !== "exactInputSingle" || !same11(p.tokenIn, leg.path[0]) || !same11(p.tokenOut, leg.path[1]) || BigInt(p.fee) !== BigInt(leg.fees[0]) || !same11(p.recipient, r.recipient) || BigInt(p.amountIn) !== leg.amountIn || BigInt(p.amountOutMinimum) !== leg.amountOutMin || BigInt(p.sqrtPriceLimitX96) !== 0n) throw bad2();
    } else if (inner.name !== "exactInput" || String(p.path).toLowerCase() !== encodeV3Path(leg.path, leg.fees) || !same11(p.recipient, r.recipient) || BigInt(p.amountIn) !== leg.amountIn || BigInt(p.amountOutMinimum) !== leg.amountOutMin) throw bad2();
  });
}
async function buildV3SplitSwapPlan(input) {
  const { venue, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain11(venue.chainId);
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V3_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V3_DEADLINE_INVALID");
  const recipient = normalize11(input.recipient);
  if (recipient === ZERO12 || BigInt(recipient) < 3n || recipient === venue.swapRouter02.toLowerCase()) throw new Error("V3_ADDRESS_INVALID");
  if (input.legs.length < 2 || input.legs.length > SPLIT_MAX_LEGS) throw new Error("V3_ROUTE_INVALID");
  const legs = input.legs.map((l) => {
    if (typeof l.amountIn !== "bigint" || l.amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
    const path = l.path.map(normalize11), fees = [...l.fees];
    if (path.length < 2 || path.length > 3 || fees.length !== path.length - 1 || new Set(path).size !== path.length || !fees.every((f) => venue.feeTiers.includes(f))) throw new Error("V3_ROUTE_INVALID");
    return { path, fees, amountIn: l.amountIn };
  });
  const tokenIn = legs[0].path[0], tokenOut = legs[0].path[legs[0].path.length - 1];
  if (legs.some((l) => l.path[0] !== tokenIn || l.path[l.path.length - 1] !== tokenOut)) throw new Error("V3_ROUTE_INVALID");
  const amountIn = sumOf(legs.map((l) => l.amountIn));
  await assertChain10(venue, readers);
  const block = await readers.head(venue.rpcs);
  const ctx = newCtx8();
  const proofs = await Promise.all(legs.map((l) => proveV3Path(venue, l.path, l.fees, l.amountIn, readers, block, "V3_POOL_NOT_FOUND", ctx)));
  const planLegs = legs.map((l, i) => {
    const expectedOut2 = proofs[i].amountOut;
    const amountOutMin2 = expectedOut2 * BigInt(1e4 - slippageBps) / 10000n;
    if (amountOutMin2 <= 0n) throw new Error("V3_AMOUNT_INVALID");
    return { path: l.path, fees: l.fees, pools: proofs[i].pools, amountIn: l.amountIn, expectedOut: expectedOut2, amountOutMin: amountOutMin2 };
  });
  const allPools = planLegs.flatMap((l) => l.pools.map((p) => p.toLowerCase()));
  if (new Set(allPools).size !== allPools.length) throw new Error("V3_ROUTE_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const router = venue.swapRouter02.toLowerCase();
  const data = ROUTER8.encodeFunctionData("multicall", [deadline, planLegs.map((l) => encodeInner(l.path, l.fees, recipient, l.amountIn, l.amountOutMin))]);
  const expectedOut = sumOf(planLegs.map((l) => l.expectedOut)), amountOutMin = sumOf(planLegs.map((l) => l.amountOutMin));
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n },
    amountOutMin,
    expectedOut,
    deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], factory: venue.factory.toLowerCase(), quoterV2: venue.quoterV2.toLowerCase(), swapRouter02: router, pools: allPools, legs: planLegs, tokenIn, tokenOut, amountIn, recipient, slippageBps, block }
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v3-split-route-quote.v1", base.chainId, router, base.route.factory, base.route.quoterV2, planLegs.map((l) => [l.pools, l.path, l.fees, l.amountIn.toString(), l.amountOutMin.toString(), l.expectedOut.toString()]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan = { ...base, quoteFingerprint };
  assertSplitCalldata(plan);
  return plan;
}
async function revalidateV3SplitSwapPlan(plan, readers, nowSeconds) {
  assertExecutionChain11(plan.chainId);
  assertSplitCalldata(plan);
  if (nowSeconds !== void 0 && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("V3_DEADLINE_INVALID");
  const r = plan.route;
  const ref = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, quoterV2: r.quoterV2, swapRouter02: r.swapRouter02 };
  await assertChain10(ref, readers);
  const block = await readers.head(r.rpcs);
  const ctx = newCtx8();
  const proofs = await Promise.all(r.legs.map((l) => proveV3Path(ref, l.path, l.fees, l.amountIn, readers, block, "V3_IDENTITY_MISMATCH", ctx, l.pools)));
  if (proofs.some((p, i) => p.amountOut < r.legs[i].amountOutMin)) throw new Error("V3_QUOTE_BELOW_MINIMUM");
  return { expectedOut: sumOf(proofs.map((p) => p.amountOut)), block };
}
var unifyPsmQuote = (q) => ({ kind: "psm", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "psm", venueId: q.venueId, leg: { ...q.leg }, path: [...q.path], fees: [...q.fees] } });
async function bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, readers, chainId, extraIntermediates = [], solidlyVenues = [], onlyTheseIntermediates = false, woofiVenues = [], dodo, psmVenues = [], v4Venues = [], v4Named = [], more = {}) {
  const shared = sharedReads(readers, SEARCH_HEAD_KEEP_MS);
  for (let attempt = 0; ; attempt++) {
    let failed = false;
    const failures = /* @__PURE__ */ new Map();
    const watch = (read) => read.catch((error) => {
      if (isRpcReadFailure(error)) failed = true;
      throw error;
    });
    const watched = { ...shared, chainId: (rpcs) => watch(shared.chainId(rpcs)), head: (rpcs) => watch(shared.head(rpcs)), call: (rpcs, to, data, block) => watch(shared.call(rpcs, to, data, block)) };
    const note = (venueId, error) => {
      const prior = failures.get(venueId);
      failures.set(venueId, { venueId, reads: (prior?.reads ?? 0) + 1, reason: error.message === "V01_PRICE_RPC_DIVERGENCE" ? "V01_PRICE_RPC_DIVERGENCE" : "V01_PRICE_RPC_FAILED" });
    };
    const routes = await bestRouteOnce(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, watched, chainId, extraIntermediates, solidlyVenues, onlyTheseIntermediates, woofiVenues, dodo, psmVenues, v4Venues, v4Named, more, note);
    if (failed && attempt < 1 && more.deadlineAt === void 0) continue;
    for (const failure of failures.values()) more.onVenueFailure?.(failure);
    return routes;
  }
}
var SEARCH_HEAD_KEEP_MS = 8e3;
async function bestRouteOnce(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, readers, chainId, extraIntermediates, solidlyVenues, onlyTheseIntermediates = false, woofiVenues = [], dodo, psmVenues = [], v4Venues = [], v4Named = [], more = {}, noteFailure) {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
  const a = normalize11(tokenIn), b2 = normalize11(tokenOut);
  if (a === b2) throw new Error("V3_ROUTE_INVALID");
  const markets = v2Markets.filter((m) => m.chainId === chainId);
  const venues2 = v3Venues.filter((v) => v.chainId === chainId);
  const mids = new Set(extraIntermediates.map(normalize11));
  if (!onlyTheseIntermediates) {
    for (const m of markets) if (m.middle !== false) {
      mids.add(m.base.address.toLowerCase());
      mids.add(m.quote.address.toLowerCase());
    }
  }
  mids.delete(a);
  mids.delete(b2);
  const intermediates = [...mids];
  const label = new Map(markets.map((m) => [m.id, m.label]));
  const readersOf = (id2) => {
    if (!noteFailure) return readers;
    const note = (read) => read.catch((error) => {
      if (isRpcReadFailure(error)) noteFailure(id2, error);
      throw error;
    });
    return { chainId: (rpcs) => note(readers.chainId(rpcs)), head: (rpcs) => note(readers.head(rpcs)), call: (rpcs, to, data, block) => note(readers.call(rpcs, to, data, block)) };
  };
  const readReserves = async (m) => {
    try {
      const s = await readV2PairState(m, readersOf(m.id));
      return { reserveBase: s.reserveBase, reserveQuote: s.reserveQuote };
    } catch {
      return { reserveBase: 0n, reserveQuote: 0n };
    }
  };
  const solidlyHere = solidlyVenues.filter((v) => v.chainId === chainId);
  const woofiHere = woofiVenues.filter((v) => v.chainId === chainId);
  const psmHere = psmVenues.filter((v) => v.chainId === chainId);
  const v4Here = v4Venues.filter((v) => v.chainId === chainId);
  const dodoSearch = dodo ? { ...dodo, venues: dodo.venues.filter((v) => v.chainId === chainId) } : null;
  const lbHere = (more.lb ?? []).filter((v) => v.chainId === chainId);
  const blackholeHere = (more.blackhole ?? []).filter((v) => v.chainId === chainId);
  const clammHere = (more.clamm ?? []).filter((v) => v.chainId === chainId);
  const curveHere = (more.curve ?? []).filter((v) => v.chainId === chainId);
  const bounded = (id2, run, empty) => {
    const at = more.deadlineAt;
    if (at === void 0) return run;
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          more.onVenueFailure?.({ venueId: id2, reads: 0, reason: "V01_SEARCH_UNFINISHED" });
          resolve(empty);
        }
      }, Math.max(0, at - Date.now()));
      run.then((v) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(v);
        }
      }, (e) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(e);
        }
      });
    });
  };
  const [v2, venueQuotes, solidly, woofi, dodoQuotes, psm, v4, lb, blackhole, clamm, curve] = await Promise.all([
    markets.length ? bounded("v2", bestV2Route(markets, a, b2, amountIn, readReserves, chainId), []) : Promise.resolve([]),
    Promise.all(venues2.map((v) => bounded(v.id, quoteVenue3(v, a, b2, amountIn, intermediates, readersOf(v.id)).catch(() => ({ routes: [], split: null })), { routes: [], split: null }))),
    solidlyHere.length ? bounded(solidlyHere.map((v) => v.id).join("+"), quoteSolidlyVenues(solidlyHere, a, b2, amountIn, intermediates, readersOf(solidlyHere.map((v) => v.id).join("+"))).catch(() => []), []) : Promise.resolve([]),
    woofiHere.length ? bounded(woofiHere.map((v) => v.id).join("+"), quoteWoofiVenues(woofiHere, a, b2, amountIn, readersOf(woofiHere.map((v) => v.id).join("+"))).catch(() => []), []) : Promise.resolve([]),
    dodoSearch?.venues.length ? bounded(dodoSearch.venues.map((v) => v.id).join("+"), quoteDodoVenues(dodoSearch, a, b2, amountIn, intermediates, readersOf(dodoSearch.venues.map((v) => v.id).join("+"))).catch(() => []), []) : Promise.resolve([]),
    psmHere.length ? bounded(psmHere.map((v) => v.id).join("+"), quotePsmVenues(psmHere, a, b2, amountIn, readersOf(psmHere.map((v) => v.id).join("+"))).catch(() => []), []) : Promise.resolve([]),
    v4Here.length ? bounded(v4Here.map((v) => v.id).join("+"), quoteV4Venues(v4Here, a, b2, amountIn, readersOf(v4Here.map((v) => v.id).join("+")), v4Named).catch(() => []), []) : Promise.resolve([]),
    lbHere.length ? bounded(lbHere.map((v) => v.id).join("+"), Promise.all(lbHere.map((v) => quoteLbVenues([v], a, b2, amountIn, intermediates, readersOf(v.id)))).then((list) => list.flat()).catch(() => []), []) : Promise.resolve([]),
    blackholeHere.length ? bounded(blackholeHere.map((v) => v.id).join("+"), Promise.all(blackholeHere.map((v) => quoteBlackholeVenues([v], a, b2, amountIn, readersOf(v.id)))).then((list) => list.flat()).catch(() => []), []) : Promise.resolve([]),
    clammHere.length ? Promise.all(clammHere.map((v) => bounded(v.id, quoteClammVenues([v], a, b2, amountIn, intermediates, readersOf(v.id)).catch(() => []), []))).then((list) => list.flat()) : Promise.resolve([]),
    curveHere.length ? bounded(curveHere.map((v) => v.id).join("+"), quoteCurveVenues(curveHere, a, b2, amountIn, readersOf(curveHere.map((v) => v.id).join("+")), more.curvePools ?? []).catch(() => []), []) : Promise.resolve([])
  ]);
  const v3 = venueQuotes.flatMap((x) => x.routes), v3split = venueQuotes.flatMap((x) => x.split ? [x.split] : []);
  const routes = [
    ...v2.map((q) => ({ kind: "v2", id: q.id, label: q.legs.map((id2) => label.get(id2) ?? id2).join(" \u2192 "), chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: q.priceImpactBps, best: false, quote: q, planner: { kind: "v2", marketIds: [...q.legs] } })),
    ...v3.map((q) => ({ kind: "v3", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "v3", venueId: q.venueId, path: [...q.path], fees: [...q.fees] } })),
    ...v3split.map((q) => ({ kind: "v3split", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "v3split", venueId: q.venueId, legs: q.legs.map((l) => ({ path: [...l.path], fees: [...l.fees], amountIn: l.amountIn })) } })),
    ...dodoQuotes.map((q) => ({ kind: "dodo", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "dodo", venueId: q.venueId, legs: q.legs.map((l) => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
    ...solidly.map((q) => ({ kind: "solidly", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "solidly", venueId: q.venueId, routes: q.legs.map((l) => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
    ...woofi.map((q) => ({ kind: "woofi", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "woofi", venueId: q.venueId, path: [...q.path], fees: [...q.fees] } })),
    ...psm.map(unifyPsmQuote),
    ...v4.map((q) => ({ kind: "v4", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "v4", venueId: q.venueId, poolId: q.poolId, key: { ...q.key }, path: [...q.path], fees: [...q.fees] } })),
    ...lb.map((q) => ({ kind: "lb", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "lb", venueId: q.venueId, legs: q.legs.map((l) => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
    ...blackhole.map((q) => ({ kind: "blackhole", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "blackhole", venueId: q.venueId, stable: q.stable, pair: q.pools[0], path: [...q.path], fees: [...q.fees] } })),
    ...curve.map((q) => ({ kind: "curve", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "curve", venueId: q.venueId, pool: q.pool, i: q.i, j: q.j, underlying: q.underlying, family: q.family, path: [...q.path], fees: [...q.fees] } })),
    ...clamm.map((q) => ({ kind: "clamm", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "clamm", venueId: q.venueId, legs: q.legs.map((l) => ({ ...l })), path: [...q.path], fees: [...q.fees] } }))
  ];
  routes.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  if (routes.length) routes[0].best = true;
  return routes;
}

// ../engine/v3-venues.example.json
var v3_venues_example_default = {
  schema: "realdex.v3-venues.v1",
  venues: [
    {
      id: "base-univ3",
      label: "Uniswap V3 \xB7 Base",
      kind: "uniswap-v3",
      chainId: 8453,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD",
      quoterV2: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
      swapRouter02: "0x2626664c2603336E57B271c5C0b26F421741e481",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "arb-univ3",
      label: "Uniswap V3 \xB7 Arbitrum One",
      kind: "uniswap-v3",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
      quoterV2: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
      swapRouter02: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "eth-univ3",
      label: "Uniswap V3 \xB7 Ethereum",
      kind: "uniswap-v3",
      chainId: 1,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
      quoterV2: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
      swapRouter02: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "op-univ3",
      label: "Uniswap V3 \xB7 Optimism",
      kind: "uniswap-v3",
      chainId: 10,
      rpcs: ["https://optimism-rpc.publicnode.com", "https://mainnet.optimism.io", "https://1rpc.io/op"],
      factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
      quoterV2: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
      swapRouter02: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "polygon-univ3",
      label: "Uniswap V3 \xB7 Polygon PoS",
      kind: "uniswap-v3",
      chainId: 137,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984",
      quoterV2: "0x61fFE014bA17989E743c5F6cB21bF9697530B21e",
      swapRouter02: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "bnb-univ3",
      label: "Uniswap V3 \xB7 BNB Chain",
      kind: "uniswap-v3",
      chainId: 56,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7",
      quoterV2: "0x78D78E420Da98ad378D7799bE8f4AF69033EB077",
      swapRouter02: "0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "bnb-pancakev3",
      label: "PancakeSwap V3 \xB7 BNB Chain",
      kind: "uniswap-v3",
      chainId: 56,
      rpcs: ["https://bsc-rpc.publicnode.com", "https://1rpc.io/bnb"],
      factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
      quoterV2: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
      swapRouter02: "0x13f4EA83D0bd40E75C8222255bc855a974568Dd4",
      feeTiers: [100, 500, 2500, 1e4]
    },
    {
      id: "avax-univ3",
      label: "Uniswap V3 \xB7 Avalanche C-Chain",
      kind: "uniswap-v3",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      factory: "0x740b1c1de25031C31FF4fC9A62f554A55cdC1baD",
      quoterV2: "0xbe0F5544EC67e9B3b2D979aaA43f18Fd87E6257F",
      swapRouter02: "0xbb00FF08d01D300023C629E8fFfFcb65A5a578cE",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "unichain-univ3",
      label: "Uniswap V3 \xB7 Unichain",
      kind: "uniswap-v3",
      chainId: 130,
      rpcs: ["https://mainnet.unichain.org", "https://unichain-rpc.publicnode.com", "https://unichain.drpc.org"],
      factory: "0x1f98400000000000000000000000000000000003",
      quoterV2: "0x385a5cf5f83e99f7bb2852b6a19c3538b9fa7658",
      swapRouter02: "0x73855d06de49d0fe4a9c42636ba96c62da12ff9c",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "worldchain-univ3",
      label: "Uniswap V3 \xB7 World Chain",
      kind: "uniswap-v3",
      chainId: 480,
      rpcs: ["https://worldchain-mainnet.g.alchemy.com/public", "https://480.rpc.thirdweb.com", "https://worldchain.drpc.org"],
      factory: "0x7a5028BDa40e7B173C278C5342087826455ea25a",
      quoterV2: "0x10158D43e6cc414deE1Bd1eB0EfC6a5cBCfF244c",
      swapRouter02: "0x091AD9e2e6e5eD44c1c66dB50e49A601F9f36cF6",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "celo-univ3",
      label: "Uniswap V3 \xB7 Celo",
      kind: "uniswap-v3",
      chainId: 42220,
      rpcs: ["https://forno.celo.org", "https://celo.drpc.org"],
      factory: "0xAfE208a311B21f13EF87E33A90049fC17A7acDEc",
      quoterV2: "0x82825d0554fA07f7FC52Ab63c961F330fdEFa8E8",
      swapRouter02: "0x5615CDAb10dc425a742d643d949a7F474C01abc4",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "zora-univ3",
      label: "Uniswap V3 \xB7 Zora",
      kind: "uniswap-v3",
      chainId: 7777777,
      rpcs: ["https://rpc.zora.energy", "https://zora.drpc.org"],
      factory: "0x7145F8aeef1f6510E92164038E1B6F8cB2c42Cbb",
      quoterV2: "0x11867e1b3348F3ce4FcC170BC5af3d23E07E64Df",
      swapRouter02: "0x7De04c96BE5159c3b5CeffC82aa176dc81281557",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "zksync-univ3",
      label: "Uniswap V3 \xB7 ZKsync Era",
      kind: "uniswap-v3",
      chainId: 324,
      rpcs: ["https://mainnet.era.zksync.io", "https://zksync.drpc.org"],
      factory: "0x8FdA5a7a8dCA67BBcDd10F02Fa0649A937215422",
      quoterV2: "0x8Cb537fc92E26d8EBBb760E632c95484b6Ea3e28",
      swapRouter02: "0x99c56385daBCE3E81d8499d0b8d0257aBC07E8A3",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "monad-univ3",
      label: "Uniswap V3 \xB7 Monad",
      kind: "uniswap-v3",
      chainId: 143,
      rpcs: ["https://rpc.monad.xyz", "https://monad-mainnet.drpc.org"],
      factory: "0x204faca1764b154221e35c0d20abb3c525710498",
      quoterV2: "0x661e93cca42afacb172121ef892830ca3b70f08d",
      swapRouter02: "0xfe31f71c1b106eac32f1a19239c9a9a72ddfb900",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "linea-univ3",
      label: "Uniswap V3 \xB7 Linea",
      kind: "uniswap-v3",
      chainId: 59144,
      rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://1rpc.io/linea"],
      factory: "0x31FAfd4889FA1269F7a13A66eE0fB458f27D72A9",
      quoterV2: "0x58ead433ea99708604c4dd7c9b7e80c70976e202",
      swapRouter02: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "linea-pancakev3",
      label: "PancakeSwap V3 \xB7 Linea",
      kind: "uniswap-v3",
      chainId: 59144,
      rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://1rpc.io/linea"],
      factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
      quoterV2: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
      swapRouter02: "0x678Aa4bF4E210cf2166753e054d5b7c31cc7fa86",
      feeTiers: [100, 500, 2500, 1e4]
    },
    {
      id: "base-pancakev3",
      label: "PancakeSwap V3 \xB7 Base",
      kind: "uniswap-v3",
      chainId: 8453,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
      quoterV2: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
      swapRouter02: "0x678Aa4bF4E210cf2166753e054d5b7c31cc7fa86",
      feeTiers: [100, 500, 2500, 1e4]
    },
    {
      id: "arb-pancakev3",
      label: "PancakeSwap V3 \xB7 Arbitrum",
      kind: "uniswap-v3",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
      quoterV2: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
      swapRouter02: "0x32226588378236Fd0c7c4053999F88aC0e5cAc77",
      feeTiers: [100, 500, 2500, 1e4]
    },
    {
      id: "eth-pancakev3",
      label: "PancakeSwap V3 \xB7 Ethereum",
      kind: "uniswap-v3",
      chainId: 1,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      factory: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865",
      quoterV2: "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997",
      swapRouter02: "0x678Aa4bF4E210cf2166753e054d5b7c31cc7fa86",
      feeTiers: [100, 500, 2500, 1e4]
    },
    {
      id: "ink-univ3",
      label: "Uniswap V3 \xB7 Ink",
      kind: "uniswap-v3",
      chainId: 57073,
      rpcs: ["https://rpc-gel.inkonchain.com", "https://ink.drpc.org", "https://ink-rpc.publicnode.com"],
      factory: "0x640887a9ba3a9c53ed27d0f7e8246a4f933f3424",
      quoterV2: "0x96b572d2d880cf2fa2563651bd23ade6f5516652",
      swapRouter02: "0x177778f19e89dd1012bdbe603f144088a95c4b53",
      feeTiers: [100, 500, 3e3, 1e4]
    },
    {
      id: "base-sepolia-univ3",
      label: "Uniswap V3 \xB7 Base Sepolia (test network)",
      kind: "uniswap-v3",
      chainId: 84532,
      rpcs: ["https://base-sepolia-rpc.publicnode.com", "https://sepolia.base.org"],
      factory: "0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24",
      quoterV2: "0xC5290058841028F1614F3A6F0F5816cAd0df5E27",
      swapRouter02: "0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4",
      feeTiers: [100, 500, 3e3, 1e4]
    }
  ]
};

// ../engine/across.ts
var ACROSS_API_HOST = "https://app.across.to";
var ACROSS_DELIVERS_NATIVE = Object.freeze({ WETH: true, USDC: false });
var ACROSS_ASSET_DECIMALS = Object.freeze({ WETH: 18, USDC: 6 });
var ACROSS_REFUSED_CHAIN_IDS = Object.freeze([250]);
var ACROSS_QUOTE_MARGIN_SECONDS = 300;
var ACROSS_MAX_FILL_WINDOW_SECONDS = 21600;
var ACROSS_MIN_FILL_WINDOW_SECONDS = 600;
var ACROSS_MAX_FEE_PERCENT = 10n;
var MAX_API_BYTES = 2e5;
var ZERO13 = "0x0000000000000000000000000000000000000000";
var same12 = (chainId, hosts) => CCTP_V2_CHAINS[chainId]?.rpcs ?? hosts;
var chain2 = (c) => Object.freeze({ ...c, tokens: Object.freeze({ ...c.tokens }), rpcs: Object.freeze([...c.rpcs]) });
var ACROSS_CHAINS = Object.freeze({
  1: chain2({ chainId: 1, name: "Ethereum", spokePool: "0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5", wrappedNative: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", tokens: { WETH: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }, rpcs: same12(1, []) }),
  10: chain2({ chainId: 10, name: "Optimism", spokePool: "0x6f26Bf09B1C792e3228e5467807a900A503c0281", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85" }, rpcs: same12(10, []) }),
  130: chain2({ chainId: 130, name: "Unichain", spokePool: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x078D782b760474a361dDA0AF3839290b0EF57AD6" }, rpcs: same12(130, []) }),
  137: chain2({ chainId: 137, name: "Polygon", spokePool: "0x9295ee1d8C5b022Be115A2AD3c30C72E34e7F096", wrappedNative: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", tokens: { WETH: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", USDC: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359" }, rpcs: same12(137, []) }),
  480: chain2({ chainId: 480, name: "World Chain", spokePool: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1" }, rpcs: same12(480, []) }),
  8453: chain2({ chainId: 8453, name: "Base", spokePool: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }, rpcs: same12(8453, []) }),
  42161: chain2({ chainId: 42161, name: "Arbitrum", spokePool: "0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A", wrappedNative: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", tokens: { WETH: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" }, rpcs: same12(42161, []) }),
  57073: chain2({ chainId: 57073, name: "Ink", spokePool: "0xeF684C38F94F48775959ECf2012D7E864ffb9dd4", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x2D270e6886d130D724215A266106e6832161EAEd" }, rpcs: same12(57073, ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com", "https://ink-rpc.publicnode.com"]) }),
  59144: chain2({ chainId: 59144, name: "Linea", spokePool: "0x7E63A5f1a8F0B4d0934B2f2327DAED3F6bb2ee75", wrappedNative: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", tokens: { WETH: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", USDC: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff" }, rpcs: same12(59144, []) })
});
var SPOKE = new Interface([
  "function deposit(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message) payable",
  "function chainId() view returns (uint256)",
  "function wrappedNativeToken() view returns (address)",
  "function getCurrentTime() view returns (uint256)",
  "function depositQuoteTimeBuffer() view returns (uint32)",
  "function fillDeadlineBuffer() view returns (uint32)",
  "function fillStatuses(bytes32) view returns (uint256)",
  "event FundsDeposited(bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 indexed destinationChainId, uint256 indexed depositId, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityDeadline, bytes32 indexed depositor, bytes32 recipient, bytes32 exclusiveRelayer, bytes message)"
]);
var ERC205 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
var DECIMALS = "0x313ce567";
var FUNDS_DEPOSITED_TOPIC = id("FundsDeposited(bytes32,bytes32,uint256,uint256,uint256,uint256,uint32,uint32,uint32,bytes32,bytes32,bytes32,bytes)");
var RELAY_TUPLE = "tuple(bytes32 depositor, bytes32 recipient, bytes32 exclusiveRelayer, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 originChainId, uint256 depositId, uint32 fillDeadline, uint32 exclusivityDeadline, bytes message)";
var ACROSS_SELECTORS = Object.freeze({
  chainId: SPOKE.getFunction("chainId").selector,
  wrappedNativeToken: SPOKE.getFunction("wrappedNativeToken").selector,
  getCurrentTime: SPOKE.getFunction("getCurrentTime").selector,
  depositQuoteTimeBuffer: SPOKE.getFunction("depositQuoteTimeBuffer").selector,
  fillDeadlineBuffer: SPOKE.getFunction("fillDeadlineBuffer").selector,
  fillStatuses: SPOKE.getFunction("fillStatuses").selector,
  deposit: SPOKE.getFunction("deposit").selector,
  decimals: DECIMALS
});
var lower2 = (a) => a.toLowerCase();
var fail = (code) => {
  throw new Error(code);
};
var normAddress = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    return fail("ACROSS_PLAN_INVALID");
  }
};
var toWord = (address12) => "0x" + "0".repeat(24) + normAddress(address12).slice(2);
var fromWord = (value) => {
  if (!/^0x[0-9a-f]{64}$/i.test(value) || !/^0{24}/.test(value.slice(2))) return fail("ACROSS_IDENTITY_MISMATCH");
  return "0x" + value.slice(26).toLowerCase();
};
var wordNumber2 = (value) => {
  if (!/^0x[0-9a-f]{64}$/i.test(value)) return fail("ACROSS_IDENTITY_MISMATCH");
  return BigInt(value);
};
function assertKnownAcrossChain(value) {
  const known = ACROSS_CHAINS[value?.chainId];
  if (!known || known !== value || ACROSS_REFUSED_CHAIN_IDS.includes(value.chainId)) throw new Error("ACROSS_CHAIN_UNKNOWN");
  return known;
}
var acrossTokenAddress = (c, asset) => {
  const token2 = assertKnownAcrossChain(c).tokens[asset];
  if (!token2) throw new Error("ACROSS_TOKEN_UNSUPPORTED");
  return lower2(token2);
};
var acrossAssetOf = (c, token2) => ["WETH", "USDC"].find((a) => c.tokens[a] !== void 0 && lower2(c.tokens[a]) === lower2(token2)) ?? null;
async function verifyAcrossChain(target, readers) {
  const c = assertKnownAcrossChain(target);
  try {
    if (await readers.chainId([...c.rpcs]) !== c.chainId) throw new Error("ACROSS_IDENTITY_MISMATCH");
    const block = await readers.head([...c.rpcs]);
    const read = (to, data) => readers.call([...c.rpcs], to, data, block);
    const tokens = Object.entries(c.tokens);
    const results = [];
    for (const [to, data] of [
      [c.spokePool, ACROSS_SELECTORS.chainId],
      [c.spokePool, ACROSS_SELECTORS.wrappedNativeToken],
      [c.spokePool, ACROSS_SELECTORS.getCurrentTime],
      [c.spokePool, ACROSS_SELECTORS.depositQuoteTimeBuffer],
      [c.spokePool, ACROSS_SELECTORS.fillDeadlineBuffer],
      ...tokens.map(([, address12]) => [address12, DECIMALS])
    ]) results.push(await read(to, data));
    const [poolChain, wrapped, now, quoteBuffer, fillBuffer, ...decimals] = results;
    if (wordNumber2(poolChain) !== BigInt(c.chainId)) throw new Error("ACROSS_IDENTITY_MISMATCH");
    if (fromWord(wrapped) !== lower2(c.wrappedNative)) throw new Error("ACROSS_IDENTITY_MISMATCH");
    tokens.forEach(([asset], i) => {
      if (wordNumber2(decimals[i]) !== BigInt(ACROSS_ASSET_DECIMALS[asset])) throw new Error("ACROSS_IDENTITY_MISMATCH");
    });
    const t = wordNumber2(now), qb = wordNumber2(quoteBuffer), fb = wordNumber2(fillBuffer);
    if (t <= 0n || t > 2n ** 40n || qb <= BigInt(ACROSS_QUOTE_MARGIN_SECONDS) || qb > 2n ** 32n || fb < BigInt(ACROSS_MIN_FILL_WINDOW_SECONDS) || fb > 2n ** 32n) throw new Error("ACROSS_IDENTITY_MISMATCH");
    return { chainId: c.chainId, block, now: Number(t), quoteTimeBuffer: Number(qb), fillDeadlineBuffer: Number(fb) };
  } catch (error) {
    if (error?.message === "ACROSS_IDENTITY_MISMATCH") throw error;
    throw new Error("ACROSS_IDENTITY_MISMATCH");
  }
}
var DEC = /^(0|[1-9][0-9]*)$/;
var decimal = (v) => typeof v === "string" && DEC.test(v) && v.length <= 78 ? BigInt(v) : fail("ACROSS_FEE_INVALID");
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var nested = (v, key) => {
  if (!isObject(v) || !isObject(v[key])) return fail("ACROSS_FEE_INVALID");
  return v[key];
};
function parseAcrossQuote(body, request, readAt) {
  const from = assertKnownAcrossChain(request.from), to = assertKnownAcrossChain(request.to);
  if (typeof request.amount !== "bigint" || request.amount <= 0n || from.chainId === to.chainId) throw new Error("ACROSS_PLAN_INVALID");
  if (!isObject(body)) return fail("ACROSS_FEE_INVALID");
  if (body.isAmountTooLow !== false) return fail("ACROSS_AMOUNT_TOO_LOW");
  if (typeof body.spokePoolAddress !== "string" || lower2(body.spokePoolAddress) !== lower2(from.spokePool)) return fail("ACROSS_FEE_INVALID");
  if (body.destinationSpokePoolAddress !== void 0 && (typeof body.destinationSpokePoolAddress !== "string" || lower2(body.destinationSpokePoolAddress) !== lower2(to.spokePool))) return fail("ACROSS_FEE_INVALID");
  const tokenIn = acrossTokenAddress(from, request.asset), tokenOut = acrossTokenAddress(to, request.asset);
  const echoIn = nested(body, "inputToken"), echoOut = nested(body, "outputToken");
  if (typeof echoIn.address !== "string" || lower2(echoIn.address) !== tokenIn || echoIn.chainId !== from.chainId) return fail("ACROSS_FEE_INVALID");
  if (typeof echoOut.address !== "string" || lower2(echoOut.address) !== tokenOut || echoOut.chainId !== to.chainId) return fail("ACROSS_FEE_INVALID");
  const total = decimal(nested(body, "totalRelayFee").total), lp = decimal(nested(body, "lpFee").total);
  const limits = nested(body, "limits");
  const minDeposit = decimal(limits.minDeposit), maxDeposit = decimal(limits.maxDeposit), maxDepositInstant = decimal(limits.maxDepositInstant);
  const outputAmount = decimal(body.outputAmount);
  const quoteTimestamp = Number(decimal(body.timestamp)), fillDeadline = Number(decimal(body.fillDeadline));
  const eta = body.estimatedFillTimeSec;
  if (typeof eta !== "number" || !Number.isFinite(eta) || eta < 0 || eta > ACROSS_MAX_FILL_WINDOW_SECONDS) return fail("ACROSS_FEE_INVALID");
  if (lp > total || total >= request.amount || total * 100n > request.amount * ACROSS_MAX_FEE_PERCENT) return fail("ACROSS_FEE_INVALID");
  if (outputAmount !== request.amount - total) return fail("ACROSS_FEE_INVALID");
  if (minDeposit > maxDeposit || request.amount < minDeposit || request.amount > maxDeposit) return fail("ACROSS_AMOUNT_OUT_OF_RANGE");
  if (!Number.isSafeInteger(quoteTimestamp) || !Number.isSafeInteger(fillDeadline) || quoteTimestamp <= 0 || fillDeadline <= quoteTimestamp || fillDeadline > 2 ** 32 - 1) return fail("ACROSS_FEE_INVALID");
  return { readAt, originChainId: from.chainId, destinationChainId: to.chainId, inputToken: tokenIn, outputToken: tokenOut, inputAmount: request.amount, outputAmount, totalRelayFee: total, lpFee: lp, relayerFee: total - lp, quoteTimestamp, fillDeadline, estimatedFillTimeSec: Math.ceil(eta), minDeposit, maxDeposit, maxDepositInstant };
}
function liveAcrossQuoteReader(fetchImpl = fetch, host = ACROSS_API_HOST) {
  return async (request) => {
    const from = assertKnownAcrossChain(request.from), to = assertKnownAcrossChain(request.to);
    const query = new URLSearchParams({ inputToken: acrossTokenAddress(from, request.asset), outputToken: acrossTokenAddress(to, request.asset), originChainId: String(from.chainId), destinationChainId: String(to.chainId), amount: request.amount.toString() });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1e4);
    let text;
    try {
      const response = await fetchImpl(`${host}/api/suggested-fees?${query}`, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
      text = await response.text();
      if (!response.ok || text.length > MAX_API_BYTES) throw new Error("ACROSS_FEE_UNAVAILABLE");
    } catch {
      throw new Error("ACROSS_FEE_UNAVAILABLE");
    } finally {
      clearTimeout(timer);
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new Error("ACROSS_FEE_INVALID");
    }
    return parseAcrossQuote(body, request, Math.floor(Date.now() / 1e3));
  };
}
var readAcrossQuote = (request) => liveAcrossQuoteReader()(request);
function checkAcrossQuoteTiming(quote, proof) {
  const window = Math.min(proof.quoteTimeBuffer, 3600) - ACROSS_QUOTE_MARGIN_SECONDS;
  if (Math.abs(proof.now - quote.quoteTimestamp) > window) throw new Error("ACROSS_QUOTE_STALE");
  const limit = proof.now + Math.min(proof.fillDeadlineBuffer, ACROSS_MAX_FILL_WINDOW_SECONDS);
  if (quote.fillDeadline > limit || quote.fillDeadline < proof.now + ACROSS_MIN_FILL_WINDOW_SECONDS) throw new Error("ACROSS_DEADLINE_INVALID");
}
async function buildAcrossDepositPlan(input) {
  const from = assertKnownAcrossChain(input.from), to = assertKnownAcrossChain(input.to);
  if (from.chainId === to.chainId) throw new Error("ACROSS_PLAN_INVALID");
  const { amount, quote, asset } = input;
  if (typeof amount !== "bigint" || amount <= 0n || asset !== "WETH" && asset !== "USDC") throw new Error("ACROSS_PLAN_INVALID");
  const account = normAddress(input.account), recipient = normAddress(input.recipient);
  if (account === ZERO13 || recipient === ZERO13) throw new Error("ACROSS_PLAN_INVALID");
  const tokenIn = acrossTokenAddress(from, asset), tokenOut = acrossTokenAddress(to, asset);
  if (quote.originChainId !== from.chainId || quote.destinationChainId !== to.chainId || quote.inputToken !== tokenIn || quote.outputToken !== tokenOut || quote.inputAmount !== amount) throw new Error("ACROSS_FEE_INVALID");
  if (quote.outputAmount !== amount - quote.totalRelayFee || quote.outputAmount <= 0n || amount < quote.minDeposit || amount > quote.maxDeposit) throw new Error("ACROSS_FEE_INVALID");
  const [origin, destination] = await Promise.all([verifyAcrossChain(from, input.readers), verifyAcrossChain(to, input.readers)]);
  checkAcrossQuoteTiming(quote, origin);
  const args = [toWord(account), toWord(recipient), toWord(tokenIn), toWord(tokenOut), amount, quote.outputAmount, BigInt(to.chainId), toWord(ZERO13), quote.quoteTimestamp, quote.fillDeadline, 0, "0x"];
  const deposit = { to: from.spokePool, data: SPOKE.encodeFunctionData("deposit", [...args]), value: 0n };
  const approval = { to: tokenIn, spender: lower2(from.spokePool), amount, data: ERC205.encodeFunctionData("approve", [from.spokePool, amount]), value: 0n };
  const d = SPOKE.decodeFunctionData("deposit", deposit.data);
  const expect = [
    ["depositor", d[0], args[0]],
    ["recipient", d[1], args[1]],
    ["inputToken", d[2], args[2]],
    ["outputToken", d[3], args[3]],
    ["inputAmount", d[4], amount],
    ["outputAmount", d[5], quote.outputAmount],
    ["destinationChainId", d[6], BigInt(to.chainId)],
    ["exclusiveRelayer", d[7], toWord(ZERO13)],
    ["quoteTimestamp", d[8], BigInt(quote.quoteTimestamp)],
    ["fillDeadline", d[9], BigInt(quote.fillDeadline)],
    ["exclusivityParameter", d[10], 0n],
    ["message", d[11], "0x"]
  ];
  for (const [, got, want] of expect) if (typeof want === "string" ? lower2(String(got)) !== lower2(want) : BigInt(got) !== want) throw new Error("ACROSS_CALLDATA_MISMATCH");
  const a = ERC205.decodeFunctionData("approve", approval.data);
  if (lower2(a[0]) !== lower2(from.spokePool) || BigInt(a[1]) !== amount) throw new Error("ACROSS_CALLDATA_MISMATCH");
  return {
    originChainId: from.chainId,
    destinationChainId: to.chainId,
    asset,
    spokePool: lower2(from.spokePool),
    depositor: account,
    recipient,
    inputToken: tokenIn,
    outputToken: tokenOut,
    amount,
    outputAmount: quote.outputAmount,
    minReceived: quote.outputAmount,
    totalRelayFee: quote.totalRelayFee,
    lpFee: quote.lpFee,
    relayerFee: quote.relayerFee,
    quoteTimestamp: quote.quoteTimestamp,
    fillDeadline: quote.fillDeadline,
    estimatedFillTimeSec: quote.estimatedFillTimeSec,
    approval,
    deposit,
    verifiedAt: { origin: origin.block, destination: destination.block },
    createdAt: origin.now
  };
}
var acrossRelayHash = (data, destinationChainId) => {
  const tuple = [toWord(data.depositor), toWord(data.recipient), toWord(data.exclusiveRelayer), toWord(data.inputToken), toWord(data.outputToken), data.inputAmount, data.outputAmount, BigInt(data.originChainId), data.depositId, data.fillDeadline, data.exclusivityDeadline, data.message];
  return keccak256(AbiCoder.defaultAbiCoder().encode([RELAY_TUPLE, "uint256"], [tuple, BigInt(destinationChainId)]));
};
function acrossRelayDataFromRecord(record, from, to, account, recipient) {
  return {
    depositor: normAddress(account),
    recipient: normAddress(recipient),
    exclusiveRelayer: ZERO13,
    inputToken: acrossTokenAddress(from, record.asset),
    outputToken: acrossTokenAddress(to, record.asset),
    inputAmount: BigInt(record.inputAmount),
    outputAmount: BigInt(record.outputAmount),
    originChainId: from.chainId,
    depositId: BigInt(record.depositId),
    fillDeadline: record.fillDeadline,
    exclusivityDeadline: 0,
    message: "0x"
  };
}
function parseAcrossDeposit(logs, expected) {
  const from = assertKnownAcrossChain(expected.from), to = assertKnownAcrossChain(expected.to);
  const pool = lower2(from.spokePool);
  const mine = logs.filter((l) => lower2(l.address) === pool && l.topics.length > 0 && lower2(l.topics[0]) === FUNDS_DEPOSITED_TOPIC);
  if (mine.length !== 1) return fail("ACROSS_DEPOSIT_UNREADABLE");
  let parsed;
  try {
    parsed = SPOKE.parseLog({ topics: [...mine[0].topics], data: mine[0].data });
  } catch {
    return fail("ACROSS_DEPOSIT_UNREADABLE");
  }
  if (!parsed) return fail("ACROSS_DEPOSIT_UNREADABLE");
  const a = parsed.args;
  const tokenIn = acrossTokenAddress(from, expected.asset), tokenOut = acrossTokenAddress(to, expected.asset);
  const ok = lower2(fromWord(a.inputToken)) === tokenIn && lower2(fromWord(a.outputToken)) === tokenOut && BigInt(a.inputAmount) === expected.amount && BigInt(a.destinationChainId) === BigInt(to.chainId) && lower2(fromWord(a.depositor)) === normAddress(expected.account) && lower2(fromWord(a.recipient)) === normAddress(expected.recipient) && fromWord(a.exclusiveRelayer) === ZERO13 && a.message === "0x" && BigInt(a.exclusivityDeadline) === 0n && BigInt(a.outputAmount) >= expected.minOutput && BigInt(a.outputAmount) > 0n && BigInt(a.outputAmount) < BigInt(a.inputAmount);
  if (!ok) return fail("ACROSS_DEPOSIT_MISMATCH");
  const data = {
    depositor: normAddress(expected.account),
    recipient: normAddress(expected.recipient),
    exclusiveRelayer: ZERO13,
    inputToken: tokenIn,
    outputToken: tokenOut,
    inputAmount: BigInt(a.inputAmount),
    outputAmount: BigInt(a.outputAmount),
    originChainId: from.chainId,
    depositId: BigInt(a.depositId),
    fillDeadline: Number(a.fillDeadline),
    exclusivityDeadline: 0,
    message: "0x"
  };
  return { asset: expected.asset, depositId: data.depositId.toString(), relayHash: acrossRelayHash(data, to.chainId), quoteTimestamp: Number(a.quoteTimestamp), fillDeadline: data.fillDeadline, inputAmount: data.inputAmount.toString(), outputAmount: data.outputAmount.toString() };
}
async function readAcrossFill(to, record, readers) {
  const c = assertKnownAcrossChain(to);
  const relayHash = record.relayHash;
  if (!/^0x[0-9a-f]{64}$/i.test(relayHash)) throw new Error("ACROSS_PLAN_INVALID");
  const block = await readers.head([...c.rpcs]);
  const [status, now] = await Promise.all([
    readers.call([...c.rpcs], c.spokePool, ACROSS_SELECTORS.fillStatuses + relayHash.slice(2), block),
    readers.call([...c.rpcs], c.spokePool, ACROSS_SELECTORS.getCurrentTime, block)
  ]);
  const s = wordNumber2(status), t = Number(wordNumber2(now));
  if (s > 2n) return fail("ACROSS_FILL_UNREADABLE");
  const name = s === 2n ? "filled" : s === 1n ? "slow-fill-requested" : "unfilled";
  return { status: name, expired: name !== "filled" && t > record.fillDeadline, block, now: t };
}

// ../engine/xsplit.ts
var XSPLIT_CHUNKS = 20n;
var XSPLIT_MAX_LEGS = 10;
var XSPLIT_MAX_CANDIDATES = 16;
var XSPLIT_BASE_LEGS = 5;
var XSPLIT_LEG_MIN_GAIN_BPS = 10n;
var XSPLIT_WIDE_MAX_MS = 8e3;
var XSPLIT_MAX_CURVE_CANDIDATES = 2;
var XSPLIT_MAX_QUOTES = 700;
var XSPLIT_MAX_MS = 25e3;
var XSPLIT_QUOTE_AHEAD = 2n;
var XSPLIT_MIN_IMPACT_BPS = 10n;
var XSPLIT_PROBE_DIVISOR = 100n;
var XSPLIT_MIN_GAIN_BPS = 10n;
var lc = (s) => s.toLowerCase();
function pinnedReaders(readers) {
  const memo = (cache2, key, read) => {
    let p = cache2.get(key);
    if (!p) {
      p = read();
      cache2.set(key, p);
      p.catch(() => cache2.delete(key));
    }
    return p;
  };
  const ids = /* @__PURE__ */ new Map(), heads = /* @__PURE__ */ new Map(), calls = /* @__PURE__ */ new Map();
  return {
    chainId: (rpcs) => memo(ids, String(rpcs), () => readers.chainId(rpcs)),
    head: (rpcs) => memo(heads, String(rpcs), () => readers.head(rpcs)),
    call: (rpcs, to, data, block) => memo(calls, `${String(rpcs)}|${lc(to)}|${data}|${block}`, () => readers.call(rpcs, to, data, block))
  };
}
function legPools(route) {
  switch (route.kind) {
    case "v2":
      return route.quote.legQuotes.map((l) => lc(l.pair));
    case "v4":
      return [lc(route.quote.poolId)];
    default:
      return route.quote.pools.map(lc);
  }
}
var isXSplitLeg = (route) => route.kind === "v2" || route.kind === "v3" || route.kind === "solidly" || route.kind === "woofi" || route.kind === "v4" || route.kind === "lb" || route.kind === "clamm" || route.kind === "blackhole" || route.kind === "curve" || route.kind === "dodo" && route.planner.legs.length === 1;
function legQuoter(route, env, readers) {
  const same13 = (pools) => {
    const want = legPools(route);
    return pools.length === want.length && pools.every((p, i) => lc(p) === want[i]);
  };
  const venueId = () => {
    const p = route.planner;
    return p.venueId ?? p.marketIds?.join("+") ?? route.id;
  };
  const guard = (read) => read().catch(async (error) => {
    if (!isRpcReadFailure(error)) return null;
    await new Promise((resolve) => setTimeout(resolve, 400));
    return read().catch((again) => {
      if (isRpcReadFailure(again)) env.onReadFailure?.(venueId());
      return null;
    });
  });
  switch (route.kind) {
    case "v3": {
      const venue = env.v3Venues.find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        const p = await quoteV3Path(venue, route.planner.path, route.planner.fees, amount, readers);
        return same13(p.pools) ? p.amountOut : null;
      });
    }
    case "solidly": {
      const venue = env.solidlyVenues.find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        const p = await quoteSolidlyRoute(venue, route.planner.routes, amount, readers);
        return same13(p.pools) ? p.amountOut : null;
      });
    }
    case "v4": {
      const venue = env.v4Venues.find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        return (await quoteV4Pool(venue, route.planner.key, route.tokenIn, amount, readers)).amountOut;
      });
    }
    case "woofi": {
      const venue = env.woofiVenues.find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        const q = (await quoteWoofiVenues([venue], route.tokenIn, route.tokenOut, amount, readers))[0];
        return q && same13(q.pools) ? q.amountOut : null;
      });
    }
    case "lb": {
      const venue = (env.lbVenues ?? []).find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        const p = await quoteLbRoute(venue, route.planner.legs, amount, readers);
        return p.amountOut > 0n ? p.amountOut : null;
      });
    }
    case "clamm": {
      const venue = (env.clammVenues ?? []).find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        const p = await quoteClammRoute(venue, route.planner.legs, amount, readers);
        return p.amountOut > 0n ? p.amountOut : null;
      });
    }
    case "blackhole": {
      const venue = (env.blackholeVenues ?? []).find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      return (amount) => guard(async () => {
        if (!venue) return null;
        const p = await quoteBlackholePool(venue, route.tokenIn, route.tokenOut, route.planner.stable, amount, readers);
        return lc(p.pair) === lc(route.planner.pair) && p.amountOut > 0n ? p.amountOut : null;
      });
    }
    case "curve": {
      const venue = (env.curveVenues ?? []).find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      const { pool, i, j, underlying, family } = route.planner;
      return (amount) => guard(async () => {
        if (!venue) return null;
        const p = await quoteCurvePool(venue, pool, route.tokenIn, route.tokenOut, amount, readers, { i, j, underlying, family });
        return p.amountOut > 0n ? p.amountOut : null;
      });
    }
    case "dodo": {
      const venue = env.dodoVenues.find((v) => v.id === route.planner.venueId && v.chainId === route.chainId);
      const pools = route.planner.legs.map((l) => l.pool);
      return (amount) => guard(async () => {
        if (!venue || !env.dodoTrader) return null;
        const q = (await quoteDodoVenues({ venues: [venue], trader: env.dodoTrader, pools }, route.tokenIn, route.tokenOut, amount, [], readers)).find((r) => r.id === route.id);
        return q && same13(q.pools) ? q.amountOut : null;
      });
    }
    case "v2": {
      const markets = route.planner.marketIds.map((id2) => env.v2Markets.find((m) => m.id === id2 && m.chainId === route.chainId));
      const startReads = () => {
        const p = (async () => Promise.all(markets.map(async (m) => {
          if (!m) throw new Error("V2_MARKET_UNKNOWN");
          return readV2PairState(m, readers);
        })))();
        p.catch(() => void 0);
        return p;
      };
      let reserves = startReads();
      return (amount) => guard(async () => {
        const states = await reserves.catch((error) => {
          reserves = startReads();
          throw error;
        });
        let out = amount, token2 = lc(route.tokenIn);
        for (let i = 0; i < markets.length; i++) {
          const m = markets[i], s = states[i];
          const baseIsIn = token2 === lc(m.base.address);
          out = v2AmountOut(out, baseIsIn ? s.reserveBase : s.reserveQuote, baseIsIn ? s.reserveQuote : s.reserveBase, m.feeBps);
          token2 = baseIsIn ? lc(m.quote.address) : lc(m.base.address);
          if (out <= 0n) return null;
        }
        return route.planner.marketIds.length === route.quote.legs.length && same13(markets.map((m) => lc(m.pair))) ? out : null;
      });
    }
  }
}
function xsplitApprovalKeys(route) {
  const keys = /* @__PURE__ */ new Set();
  for (const { route: leg } of route.planner.legs) {
    switch (leg.kind) {
      case "v4":
        keys.add("permit2");
        break;
      case "curve":
        keys.add(`curve:${leg.planner.pool.toLowerCase()}`);
        break;
      case "v2":
        keys.add(`v2:${leg.quote.router ?? leg.quote.factory}`);
        break;
      case "solidly":
        keys.add(`solidly:${leg.planner.venueId}:${leg.planner.routes[0]?.tickSpacing !== void 0 ? leg.planner.routes[0].factory.toLowerCase() : "classic"}`);
        break;
      default:
        keys.add(`${leg.kind}:${leg.planner.venueId}`);
    }
  }
  return [...keys];
}
var xsplitPermitCount = (route) => route.planner.legs.filter((l) => l.route.kind === "v4").length;
var bigDesc = (x, y) => x === y ? 0 : x > y ? -1 : 1;
function pickCandidates(priced, max = XSPLIT_MAX_CANDIDATES) {
  const cands = [], used = /* @__PURE__ */ new Set();
  let curve = 0;
  for (const r of priced) {
    if (cands.length >= max) break;
    if (r.kind === "curve" && curve >= XSPLIT_MAX_CURVE_CANDIDATES) continue;
    const pools = legPools(r);
    if (pools.some((p) => used.has(p))) continue;
    cands.push(r);
    pools.forEach((p) => used.add(p));
    if (r.kind === "curve") curve++;
  }
  return cands;
}
async function waterFill(a) {
  const chunks = a.chunks ?? XSPLIT_CHUNKS, maxLegs = a.maxLegs ?? XSPLIT_MAX_LEGS, chunk = a.amountIn / chunks;
  if (chunk <= 0n) return null;
  const alloc = Array.from({ length: a.n }, () => 0n), outs = Array.from({ length: a.n }, () => 0n), dead = Array.from({ length: a.n }, (_, i) => !a.allowed[i]);
  const sizeAt = (k) => k === chunks - 1n ? a.amountIn - chunk * (chunks - 1n) : chunk;
  let lead = -1;
  for (let k = 0n; k < chunks; k++) {
    a.tick?.();
    const size = sizeAt(k);
    if (lead >= 0 && !dead[lead] && a.prefetch) for (let j = 1n, ahead = alloc[lead] + size; j <= XSPLIT_QUOTE_AHEAD && k + j < chunks; j++) {
      ahead += sizeAt(k + j);
      a.prefetch(lead, ahead);
    }
    const legsUsed = alloc.filter((x) => x > 0n).length;
    const tries = await Promise.all(Array.from({ length: a.n }, async (_, i) => {
      if (dead[i] || alloc[i] === 0n && legsUsed >= maxLegs) return null;
      const out = await a.quote(i, alloc[i] + size);
      if (out === null) {
        dead[i] = true;
        return null;
      }
      return { i, out };
    }));
    let pick = null, pickGain = 0n;
    for (const t of tries) {
      if (!t) continue;
      const gain = t.out - outs[t.i];
      if (gain > 0n && (pick === null || gain > pickGain)) {
        pick = t;
        pickGain = gain;
      }
    }
    if (!pick) return null;
    alloc[pick.i] += size;
    outs[pick.i] = pick.out;
    lead = pick.i;
  }
  return { alloc, outs };
}
async function searchCrossVenueSplit(input) {
  const { amountIn } = input;
  if (amountIn / XSPLIT_CHUNKS <= 0n || input.routes.length === 0) return null;
  const pinned = pinnedReaders(input.readers);
  const quoterFor = input.legQuoterFor ?? ((route, readers) => legQuoter(route, input.env, readers));
  const probeRoute = input.routes.find(isXSplitLeg);
  if (!probeRoute) return null;
  try {
    const impactOf = (r) => r.priceImpactBps ?? (r.kind === "v3" || r.kind === "v3split" ? r.quote.impactBps ?? null : null);
    const impacts = input.routes.map(impactOf).filter((x) => typeof x === "number" && Number.isFinite(x));
    const leader = input.routes[0], leaderKnown = impactOf(leader);
    const known = leaderKnown ?? (impacts.length ? Math.min(...impacts) : null);
    if (known !== null && known !== void 0 && BigInt(Math.floor(known)) <= XSPLIT_MIN_IMPACT_BPS) return null;
    if (leaderKnown === null || known === null) {
      const probe = isXSplitLeg(leader) ? leader : probeRoute;
      const small = amountIn / XSPLIT_PROBE_DIVISOR;
      if (small <= 0n) return null;
      const head = await quoterFor(probe, pinned)(small);
      if (head === null || (head * amountIn - probe.amountOut * small) * 10000n <= head * amountIn * XSPLIT_MIN_IMPACT_BPS) return null;
    }
    const gasRead = input.gas ? input.gas().catch(() => null) : Promise.resolve(null);
    const found = /* @__PURE__ */ new Map(), rate = /* @__PURE__ */ new Map();
    const consider = (list) => {
      for (const r of list) {
        if (!isXSplitLeg(r) || r.amountIn <= 0n) continue;
        if (!found.has(r.id)) found.set(r.id, r);
        const x = r.amountOut * 10n ** 24n / r.amountIn;
        if (x > (rate.get(r.id) ?? -1n)) rate.set(r.id, x);
      }
    };
    consider(input.routes);
    if (input.discover) {
      try {
        consider(await input.discover(amountIn / 4n > 0n ? amountIn / 4n : amountIn));
      } catch {
      }
    }
    const priced = [...found.values()].sort((x, y) => bigDesc(rate.get(x.id), rate.get(y.id)) || (x.id < y.id ? -1 : 1));
    const cands = pickCandidates(priced);
    if (cands.length < 2) return null;
    const quoters = cands.map((r) => quoterFor(r, pinned));
    let calls = 0;
    const memo = /* @__PURE__ */ new Map();
    const counted = /* @__PURE__ */ new Set();
    const get = (i, amount) => {
      const key = `${i}|${amount}`;
      let p = memo.get(key);
      if (!p) {
        p = quoters[i](amount);
        p.catch(() => void 0);
        memo.set(key, p);
      }
      return p;
    };
    const quote = (i, amount) => {
      const key = `${i}|${amount}`;
      if (!counted.has(key)) {
        if (++calls > XSPLIT_MAX_QUOTES) throw new Error("XSPLIT_BUDGET");
        counted.add(key);
      }
      return get(i, amount);
    };
    const stopAt = Math.min(input.deadlineAt ?? Infinity, Date.now() + XSPLIT_MAX_MS);
    const tick = () => {
      if (Date.now() > stopAt) throw new Error("XSPLIT_TIME");
    };
    let tickNow = tick;
    const fill = (allowed, maxLegs = XSPLIT_MAX_LEGS) => waterFill({ n: cands.length, allowed, amountIn, quote, prefetch: (i, amount) => void get(i, amount), tick: () => tickNow(), maxLegs });
    const usedOf = (f) => cands.map((_, i) => i).filter((i) => f.alloc[i] > 0n);
    const baseCands = Math.min(cands.length, 10);
    const allowedA = cands.map((_, i) => i < baseCands);
    let best = await fill(allowedA, XSPLIT_BASE_LEGS);
    if (!best || usedOf(best).length < 2) return null;
    const wide = usedOf(best).length >= XSPLIT_BASE_LEGS && cands.length > XSPLIT_BASE_LEGS || cands.length > baseCands;
    const gas = await gasRead;
    if (input.gas && !gas) return null;
    const cost = (f) => gas ? gas(usedOf(f).map((i) => cands[i])) : 0n;
    const net = (f) => f.outs.reduce((s, o) => s + o, 0n) - cost(f);
    const stopped = (error) => {
      if (!(error instanceof Error && (error.message === "XSPLIT_BUDGET" || error.message === "XSPLIT_TIME"))) throw error;
    };
    const legFloor = probeRoute.amountOut * XSPLIT_LEG_MIN_GAIN_BPS / 10000n;
    const prune = async (from, keep) => {
      let cur = from, curNet = net(cur);
      for (; ; ) {
        const used = usedOf(cur);
        if (used.length <= 2) break;
        const drop = used.reduce((m, i) => cur.outs[i] < cur.outs[m] ? i : m);
        const next = await fill(cands.map((_, i) => used.includes(i) && i !== drop), Math.max(XSPLIT_BASE_LEGS, used.length - 1));
        if (!next || usedOf(next).length < 2) break;
        const nextNet = net(next);
        if (nextNet <= curNet && !(used.length > XSPLIT_BASE_LEGS && nextNet + legFloor > curNet)) break;
        cur = next;
        curNet = nextNet;
        keep?.(cur);
      }
      return cur;
    };
    if (gas) {
      try {
        best = await prune(best, (kept) => {
          best = kept;
        });
      } catch (error) {
        stopped(error);
      }
      if (wide) {
        const wideStop = Math.min(stopAt, Date.now() + XSPLIT_WIDE_MAX_MS, input.softAt ?? Infinity);
        tickNow = () => {
          if (Date.now() > wideStop) throw new Error("XSPLIT_TIME");
        };
        try {
          const widened = await fill(cands.map(() => true));
          if (widened && usedOf(widened).length > usedOf(best).length) {
            const pruned = await prune(widened);
            const extraLegs = Math.max(0, usedOf(pruned).length - usedOf(best).length);
            if (usedOf(pruned).length >= 2 && net(pruned) > net(best) + BigInt(extraLegs) * legFloor) best = pruned;
          }
        } catch (error) {
          stopped(error);
        }
      }
    }
    const { alloc } = best;
    const chosen = cands.map((route, i) => ({ route, i })).filter(({ i }) => alloc[i] > 0n);
    const fresh = pinnedReaders(input.readers);
    const [finals, baseFresh] = await Promise.all([Promise.all(chosen.map(({ route, i }) => quoterFor(route, fresh)(alloc[i]))), quoterFor(probeRoute, fresh)(amountIn)]);
    if (finals.some((o) => o === null || o <= 0n)) return null;
    const legs = chosen.map(({ route, i }, n2) => ({ route, amountIn: alloc[i], amountOut: finals[n2] }));
    const total = legs.reduce((s, l) => s + l.amountOut, 0n);
    const splitNet = total - (gas ? gas(legs.map((l) => l.route)) : 0n);
    const baseNet = (baseFresh ?? probeRoute.amountOut) - (gas ? gas([probeRoute]) : 0n);
    const baseline = [baseNet, ...input.routes.filter((r) => !isXSplitLeg(r)).map((r) => r.amountOut)].reduce((a, b2) => b2 > a ? b2 : a);
    if (splitNet * 10000n <= baseline * (10000n + XSPLIT_MIN_GAIN_BPS)) return null;
    legs.sort((x, y) => x.route.id < y.route.id ? -1 : x.route.id > y.route.id ? 1 : 0);
    const share = (l) => Number(l.amountIn * 100n / amountIn);
    const legRoutes = legs.map((l) => ({ route: { ...l.route, amountIn: l.amountIn, amountOut: l.amountOut, quote: { ...l.route.quote, amountIn: l.amountIn, amountOut: l.amountOut } }, amountIn: l.amountIn }));
    return {
      kind: "xsplit",
      id: `xsplit:${legs.map((l) => `${l.route.id}@${share(l)}`).join("+")}`,
      label: legs.map((l) => `${l.route.label} ${share(l)}%`).join(" + "),
      chainId: input.chainId,
      tokenIn: lc(input.tokenIn),
      tokenOut: lc(input.tokenOut),
      amountIn,
      amountOut: total,
      hops: legs.some((l) => l.route.hops === 2) ? 2 : 1,
      priceImpactBps: null,
      best: false,
      quote: { legs: legs.map((l) => ({ id: l.route.id, kind: l.route.kind, label: l.route.label, pools: legPools(l.route), amountIn: l.amountIn, amountOut: l.amountOut })), partialFillPossible: true },
      planner: { kind: "xsplit", legs: legRoutes, partialFillPossible: true }
    };
  } catch {
    return null;
  }
}

// ../engine/route-hints.ts
var ADDRESS2 = /^0x[0-9a-f]{40}$/;
var norm = (a) => a.toLowerCase();
var KYBER_CHAINS = { 1: "ethereum", 10: "optimism", 56: "bsc", 137: "polygon", 8453: "base", 42161: "arbitrum", 43114: "avalanche", 59144: "linea" };
var V3_SOURCES = [[/univ3/, "uniswapv3"], [/pancakev3/, "pancake-v3"]];
var V2_SOURCES = [[/univ2/, "uniswap"], [/sushiv2/, "sushiswap"], [/baseswap/, "baseswap"], [/quickv2/, "quickswap"], [/pancakev2/, "pancake"], [/joev1/, "traderjoe"], [/pangolin/, "pangolin"]];
var SOLIDLY_SOURCES = [
  [/aerodrome/, ["aerodrome", "aerodrome-cl", "aerodrome-slipstream"]],
  [/velodrome/, ["velodrome-v2", "velodrome-cl", "velodrome-slipstream"]]
];
var WOOFI_SOURCE = "woofi-v3";
var DODO_SOURCES = ["dodo-dpp", "dodo-dsp", "dodo-dvm"];
var PSM_SOURCES = ["lite-psm"];
var V4_SOURCES = ["uniswap-v4", "uniswap-v4-stable-stable"];
var LB_SOURCES = [[/lfj/, ["traderjoe-v21", "traderjoe-v22"]], [/pharaoh/, ["pharaoh-lb"]]];
var BLACKHOLE_SOURCES = ["blackhole-v2"];
var CLAMM_SOURCES = [[/sushi-v3/, "sushiswap-v3"], [/pharaoh-cl/, "pharaoh-v3"], [/etherex-cl/, "etherex-cl"], [/nile-cl/, "nile-v2"], [/pangolin-v3/, "pangolin-v3"], [/camelot-v3/, "camelot-v3"], [/quickswap-v3/, "quickswap-v3"], [/lynex/, "lynex"], [/blackhole-cl/, "blackhole-v4"]];
var CURVE_SOURCES = ["curve", "curve-stable-plain", "curve-stable-ng", "curve-stable-meta-ng", "curve-tricrypto-ng", "curve-twocrypto-ng"];
var SINGLE_HOP_ONLY = /* @__PURE__ */ new Set(["blackhole-v4"]);
var MAX_V4_KEYS = 8;
var sourceOf = (table, id2) => table.find(([re]) => re.test(id2))?.[1] ?? null;
var KYBER_HINT_TIMEOUT_MS = 2500;
var WIDEN_BELOW_HINT_BPS = 5n;
var MAX_HINT_BYTES = 2e5;
var MAX_HINT_ROUTES = 48;
var MAX_CL_POOLS = 8;
var MAX_CURVE_POOLS = 8;
var FACTORY_SELECTOR = "0xc45a0155";
function tokenWalks(edges, a, b2, max = 8) {
  const next = /* @__PURE__ */ new Map();
  for (const key of edges.keys()) {
    const [from, to] = key.split(">");
    next.set(from, [...next.get(from) ?? [], to]);
  }
  const found = [];
  const walk = (path) => {
    const last = path[path.length - 1];
    if (last === b2) {
      if (path.length >= 3) found.push(path);
      return;
    }
    if (path.length >= 4) return;
    for (const to of next.get(last) ?? []) if (!path.includes(to)) walk([...path, to]);
  };
  walk([a]);
  const crossVenue = (p) => {
    const sets = p.slice(0, -1).map((t, i) => edges.get(t + ">" + p[i + 1]));
    return ![...sets[0]].some((n2) => sets.every((x) => x.has(n2)));
  };
  return found.filter(crossVenue).slice(0, max);
}
function kyberRouteHints(fetchImpl = fetch, base = "https://aggregator-api.kyberswap.com") {
  return async (q) => {
    const slug = KYBER_CHAINS[q.chainId];
    const a = norm(q.tokenIn), b2 = norm(q.tokenOut);
    if (!slug || !ADDRESS2.test(a) || !ADDRESS2.test(b2) || q.amountIn <= 0n) return null;
    const v3 = q.v3Venues.filter((v) => v.chainId === q.chainId);
    const v2 = q.v2Markets.filter((m) => m.chainId === q.chainId);
    const solidly = q.solidlyVenues.filter((v) => v.chainId === q.chainId);
    const v3Of = /* @__PURE__ */ new Map(), solidlyOf = /* @__PURE__ */ new Map(), v2Names = /* @__PURE__ */ new Set();
    for (const v of v3) {
      const s = sourceOf(V3_SOURCES, v.id);
      if (s) v3Of.set(s, [...v3Of.get(s) ?? [], v.id]);
    }
    for (const m of v2) {
      const s = sourceOf(V2_SOURCES, m.id);
      if (s) v2Names.add(s);
    }
    for (const v of solidly) for (const [re, names2] of SOLIDLY_SOURCES) if (re.test(v.id)) for (const s of names2) solidlyOf.set(s, [...solidlyOf.get(s) ?? [], v.id]);
    const woofi = (q.woofiVenues ?? []).filter((v) => v.chainId === q.chainId);
    const dodoIds = (q.dodoVenues ?? []).filter((v) => v.chainId === q.chainId).map((v) => v.id);
    const v4 = (q.v4Venues ?? []).filter((v) => v.chainId === q.chainId);
    const psmIds = (q.psmVenues ?? []).filter((v) => v.chainId === q.chainId).map((v) => v.id);
    const lb = (q.lbVenues ?? []).filter((v) => v.chainId === q.chainId);
    const blackhole = (q.blackholeVenues ?? []).filter((v) => v.chainId === q.chainId);
    const clamm = (q.clammVenues ?? []).filter((v) => v.chainId === q.chainId);
    const curve = (q.curveVenues ?? []).filter((v) => v.chainId === q.chainId);
    const clammOf = /* @__PURE__ */ new Map();
    for (const v of clamm) {
      const name = sourceOf(CLAMM_SOURCES, v.id);
      if (name) clammOf.set(name, [...clammOf.get(name) ?? [], v.id]);
    }
    const lbOf = /* @__PURE__ */ new Map();
    for (const v of lb) for (const [re, names2] of LB_SOURCES) if (re.test(v.id)) for (const name of names2) lbOf.set(name, [...lbOf.get(name) ?? [], v.id]);
    const sources = [...v3Of.keys(), ...clammOf.keys(), ...v2Names, ...solidlyOf.keys(), ...woofi.length ? [WOOFI_SOURCE] : [], ...dodoIds.length ? DODO_SOURCES : [], ...psmIds.length ? PSM_SOURCES : [], ...v4.length ? V4_SOURCES : [], ...lbOf.keys(), ...blackhole.length ? BLACKHOLE_SOURCES : [], ...curve.length ? CURVE_SOURCES : []];
    if (!sources.length) return null;
    const url = `${base}/${slug}/api/v1/routes?tokenIn=${a}&tokenOut=${b2}&amountIn=${q.amountIn.toString()}&includedSources=${sources.join(",")}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KYBER_HINT_TIMEOUT_MS);
    let body;
    try {
      const response = await fetchImpl(url, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      if (!response.ok) return null;
      const text = await response.text();
      if (text.length > MAX_HINT_BYTES) return null;
      body = JSON.parse(text);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
    const summary = body?.data?.routeSummary;
    const route = summary?.route;
    if (!Array.isArray(route) || route.length === 0 || route.length > MAX_HINT_ROUTES) return null;
    const hint = { v3VenueIds: [], v2: false, solidlyVenueIds: [], intermediates: [], clNamed: false, clPools: [] };
    if (typeof summary?.amountOut === "string" && /^[0-9]{1,40}$/.test(summary.amountOut) && BigInt(summary.amountOut) > 0n) hint.quotedOut = BigInt(summary.amountOut);
    const edges = /* @__PURE__ */ new Map();
    for (const path of route) {
      if (!Array.isArray(path) || path.length === 0 || path.length > 4) return null;
      for (const swap of path) {
        const s = swap;
        if (typeof s.exchange !== "string" || typeof s.tokenIn !== "string" || typeof s.tokenOut !== "string") return null;
        const tIn = norm(s.tokenIn), tOut = norm(s.tokenOut);
        if (!ADDRESS2.test(tIn) || !ADDRESS2.test(tOut)) return null;
        for (const t of [tIn, tOut]) if (t !== a && t !== b2 && !hint.intermediates.includes(t)) hint.intermediates.push(t);
        {
          const key = tIn + ">" + tOut;
          const names2 = edges.get(key) ?? /* @__PURE__ */ new Set();
          for (const ex of s.exchange.split("/")) if (!SINGLE_HOP_ONLY.has(ex)) names2.add(ex);
          edges.set(key, names2);
        }
        const parts = s.exchange.includes("/") ? s.exchange.split("/") : [s.exchange];
        let unmapped = 0;
        for (const ex of parts) {
          if (v3Of.has(ex)) {
            for (const id2 of v3Of.get(ex)) if (!hint.v3VenueIds.includes(id2)) hint.v3VenueIds.push(id2);
          } else if (solidlyOf.has(ex)) {
            if (/-cl$|slipstream/.test(ex)) {
              hint.clNamed = true;
              const pool = typeof s.pool === "string" ? norm(s.pool) : "";
              if (ADDRESS2.test(pool) && !hint.clPools.includes(pool) && hint.clPools.length < MAX_CL_POOLS) hint.clPools.push(pool);
            }
            for (const id2 of solidlyOf.get(ex)) if (!hint.solidlyVenueIds.includes(id2)) hint.solidlyVenueIds.push(id2);
          } else if (ex === WOOFI_SOURCE && woofi.length) {
            hint.woofiVenueIds ??= [];
            for (const v of woofi) if (!hint.woofiVenueIds.includes(v.id)) hint.woofiVenueIds.push(v.id);
          } else if (v4.length && V4_SOURCES.includes(ex)) {
            const extra = s.poolExtra ?? {};
            const manager = typeof extra.manager === "string" ? norm(extra.manager) : "", router = typeof extra.router === "string" ? norm(extra.router) : "";
            const venue = v4.find((v) => v.poolManager === manager && v.universalRouter === router);
            if (!venue && parts.length > 1) {
              unmapped++;
              continue;
            }
            if (!venue) return null;
            hint.v4VenueIds ??= [];
            hint.v4Keys ??= [];
            if (!hint.v4VenueIds.includes(venue.id)) hint.v4VenueIds.push(venue.id);
            try {
              const key = v4PoolKey(tIn, tOut, Number(extra.fee), Number(extra.tickSpacing), typeof extra.hookAddress === "string" ? extra.hookAddress : "");
              if (typeof s.pool === "string" && norm(s.pool) === v4PoolId(key) && hint.v4Keys.length < MAX_V4_KEYS && !hint.v4Keys.some((k) => v4PoolId(k) === norm(s.pool))) hint.v4Keys.push(key);
            } catch {
            }
          } else if (lbOf.has(ex)) {
            hint.lbVenueIds ??= [];
            for (const id2 of lbOf.get(ex)) if (!hint.lbVenueIds.includes(id2)) hint.lbVenueIds.push(id2);
          } else if (blackhole.length && BLACKHOLE_SOURCES.includes(ex)) {
            hint.blackholeVenueIds ??= [];
            for (const v of blackhole) if (!hint.blackholeVenueIds.includes(v.id)) hint.blackholeVenueIds.push(v.id);
          } else if (curve.length && CURVE_SOURCES.includes(ex)) {
            hint.curveVenueIds ??= [];
            for (const v of curve) if (!hint.curveVenueIds.includes(v.id)) hint.curveVenueIds.push(v.id);
            const cp = typeof s.pool === "string" ? norm(s.pool) : "";
            if (tIn === a && tOut === b2 && ADDRESS2.test(cp) && !(hint.curvePools ??= []).includes(cp) && hint.curvePools.length < MAX_CURVE_POOLS) hint.curvePools.push(cp);
          } else if (clammOf.has(ex)) {
            hint.clammVenueIds ??= [];
            for (const id2 of clammOf.get(ex)) if (!hint.clammVenueIds.includes(id2)) hint.clammVenueIds.push(id2);
          } else if (psmIds.length && PSM_SOURCES.includes(ex)) {
            hint.psmVenueIds = hint.psmVenueIds ?? [];
            for (const id2 of psmIds) if (!hint.psmVenueIds.includes(id2)) hint.psmVenueIds.push(id2);
          } else if (v2Names.has(ex)) hint.v2 = true;
          else if (dodoIds.length && DODO_SOURCES.includes(ex)) {
            const pool = typeof s.pool === "string" ? norm(s.pool) : "";
            if (!ADDRESS2.test(pool)) return null;
            hint.dodoVenueIds = [.../* @__PURE__ */ new Set([...hint.dodoVenueIds ?? [], ...dodoIds])];
            if (!(hint.dodoPools ?? []).includes(pool)) hint.dodoPools = [...hint.dodoPools ?? [], pool];
          } else if (parts.length === 1) return null;
          else unmapped++;
        }
        if (parts.length > 1 && unmapped === parts.length) return null;
      }
    }
    const walks = tokenWalks(edges, a, b2);
    if (walks.length) hint.paths = walks;
    return hint;
  };
}
var withoutLaterDeployments = (v) => {
  const { slipstreamMore: _later, ...rest } = v;
  return rest;
};
async function laterDeploymentsFor(v, hint, readers) {
  if (!v.slipstreamMore) return v;
  if (hint.clNamed === false) return withoutLaterDeployments(v);
  if (!hint.clPools?.length) return v;
  try {
    const block = await readers.head(v.rpcs);
    const factories = /* @__PURE__ */ new Set();
    for (const pool of hint.clPools) {
      const raw = await readers.call(v.rpcs, pool, FACTORY_SELECTOR, block);
      if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) return v;
      factories.add("0x" + raw.slice(-40).toLowerCase());
    }
    const keep = v.slipstreamMore.filter((c) => factories.has(c.factory.toLowerCase()));
    return keep.length ? { ...v, slipstreamMore: keep } : withoutLaterDeployments(v);
  } catch {
    return v;
  }
}
function mergeRoutes(narrowed, all) {
  const seen = /* @__PURE__ */ new Set();
  const merged = [];
  for (const route of [...narrowed, ...all]) if (!seen.has(route.id)) {
    seen.add(route.id);
    merged.push({ ...route, best: false });
  }
  merged.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  if (merged.length) merged[0].best = true;
  return merged;
}
async function hintedRoute(hints, v2Markets, v3Venues, tokenIn, tokenOut, amountIn, readers, chainId, extraIntermediates = [], solidlyVenues = [], woofiVenues = [], options = {}, dodo, psmVenues = []) {
  const v4All = options.v4Venues ?? [];
  const more = options.more ?? {};
  let hint = null;
  try {
    hint = await hints({ chainId, tokenIn, tokenOut, amountIn, v2Markets, v3Venues, solidlyVenues, woofiVenues, ...dodo ? { dodoVenues: dodo.venues } : {}, ...psmVenues.length ? { psmVenues } : {}, ...v4All.length ? { v4Venues: v4All } : {}, ...more.lb?.length ? { lbVenues: more.lb } : {}, ...more.blackhole?.length ? { blackholeVenues: more.blackhole } : {}, ...more.clamm?.length ? { clammVenues: more.clamm } : {}, ...more.curve?.length ? { curveVenues: more.curve } : {} });
  } catch {
    hint = null;
  }
  if (!hint) return bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, readers, chainId, extraIntermediates, solidlyVenues, false, woofiVenues, dodo, psmVenues, v4All, [], more);
  const shared = sharedReads(readers);
  const wholeFailures = [], narrowedFailures = [];
  const clammNamed = () => (more.clamm ?? []).filter((v) => v.chainId === chainId && (hint.clammVenueIds ?? []).includes(v.id));
  const curveNamed = () => (more.curve ?? []).filter((v) => v.chainId === chainId && (hint.curveVenueIds ?? []).includes(v.id));
  const whole = () => bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, shared, chainId, extraIntermediates, solidlyVenues, false, woofiVenues, dodo, psmVenues, v4All, hint.v4Keys ?? [], { ...more, clamm: clammNamed(), curve: curveNamed(), curvePools: hint.curvePools ?? [], onVenueFailure: (failure) => {
    wholeFailures.push(failure);
  } });
  const report = (...lists) => {
    for (const list of lists) for (const failure of list) more.onVenueFailure?.(failure);
  };
  const v3 = v3Venues.filter((v) => v.chainId === chainId && hint.v3VenueIds.includes(v.id));
  const v2 = hint.v2 ? v2Markets : [];
  const solidly = await Promise.all(solidlyVenues.filter((v) => v.chainId === chainId && hint.solidlyVenueIds.includes(v.id)).map((v) => laterDeploymentsFor(v, hint, shared)));
  const woofi = woofiVenues.filter((v) => v.chainId === chainId && (hint.woofiVenueIds ?? []).includes(v.id));
  const dodoHinted = dodo && hint.dodoPools?.length ? { venues: dodo.venues.filter((v) => v.chainId === chainId && (hint.dodoVenueIds ?? []).includes(v.id)), trader: dodo.trader, pools: hint.dodoPools } : void 0;
  const psm = psmVenues.filter((v) => v.chainId === chainId);
  const v4 = v4All.filter((v) => v.chainId === chainId && (hint.v4VenueIds ?? []).includes(v.id));
  const lb = (more.lb ?? []).filter((v) => v.chainId === chainId && (hint.lbVenueIds ?? []).includes(v.id));
  const blackhole = (more.blackhole ?? []).filter((v) => v.chainId === chainId && (hint.blackholeVenueIds ?? []).includes(v.id));
  const clamm = (more.clamm ?? []).filter((v) => v.chainId === chainId && (hint.clammVenueIds ?? []).includes(v.id));
  const curveHinted = curveNamed();
  const speculative = options.parallel ? whole() : null;
  speculative?.catch(() => void 0);
  const narrowed = await bestRoute(v2, v3, tokenIn, tokenOut, amountIn, shared, chainId, hint.intermediates, solidly, true, woofi, dodoHinted, psm, v4, hint.v4Keys ?? [], { lb, blackhole, clamm, curve: curveHinted, curvePools: hint.curvePools ?? [], onVenueFailure: (failure) => {
    narrowedFailures.push(failure);
  }, ...more.deadlineAt !== void 0 ? { deadlineAt: more.deadlineAt } : {} });
  const behind = hint.quotedOut !== void 0 && narrowed.length > 0 && narrowed[0].amountOut * 10000n < hint.quotedOut * (10000n - WIDEN_BELOW_HINT_BPS);
  if (narrowed.length && !behind) {
    report(narrowedFailures);
    return narrowed;
  }
  if (more.deadlineAt !== void 0 && Date.now() >= more.deadlineAt) {
    report(narrowedFailures);
    more.onVenueFailure?.({ venueId: "whole-list", reads: 0, reason: "V01_SEARCH_UNFINISHED" });
    return narrowed;
  }
  const all = await (speculative ?? whole());
  if (!all.length) {
    report(wholeFailures, narrowedFailures);
    return narrowed;
  }
  report(wholeFailures, narrowedFailures);
  return mergeRoutes(narrowed, all);
}

// ../engine/hop-route.ts
var XHOP_MAX_HOPS = 3;
var XHOP_MAX_PATHS = 3;
var XHOP_MIN_GAIN_BPS = 10n;
var XHOP_TRIGGER_BPS = 10n;
var XHOP_MAX_MS = 2e4;
var HOP_WAIT_GAP_BPS = 40n;
var HOP_EARLY_START_MS = 2e3;
var HOP_HINT_GRACE_MS = 1500;
var lc2 = (s) => s.toLowerCase();
function hopPaths(tokenIn, tokenOut, hint, max = XHOP_MAX_PATHS) {
  const a = lc2(tokenIn), b2 = lc2(tokenOut);
  const out = [], seen = /* @__PURE__ */ new Set();
  for (const raw of hint?.paths ?? []) {
    const path = raw.map(lc2);
    if (path.length < 3 || path.length > XHOP_MAX_HOPS + 1 || path[0] !== a || path[path.length - 1] !== b2 || new Set(path).size !== path.length) continue;
    const key = path.join(">");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(path);
    if (out.length >= max) break;
  }
  return out;
}
function hopTriggered(bestSingleOut, hint) {
  if (!hint) return false;
  if (hint.quotedOut === void 0) return true;
  return bestSingleOut * 10000n < hint.quotedOut * (10000n - XHOP_TRIGGER_BPS);
}
function hopWorthWaiting(bestSingleOut, hint) {
  if (!hint || hint.quotedOut === void 0) return false;
  return bestSingleOut * 10000n < hint.quotedOut * (10000n - HOP_WAIT_GAP_BPS);
}
var isHop = (route) => route.amountOut > 0n;
async function searchHopChains(input) {
  const deadline = input.deadlineAt;
  const at = () => typeof deadline === "function" ? deadline() : deadline;
  const expired = () => {
    const d = at();
    return d !== void 0 && Date.now() > d;
  };
  const run = async (path) => {
    let amount = input.amountIn;
    const routes = [];
    for (let i = 0; i < path.length - 1; i++) {
      if (expired()) return null;
      const list = (await input.quote(path[i], path[i + 1], amount, i === path.length - 2)).filter(isHop);
      const top = list[0];
      if (!top || lc2(top.tokenIn) !== lc2(path[i]) || lc2(top.tokenOut) !== lc2(path[i + 1]) || top.amountIn !== amount) return null;
      routes.push(top);
      amount = top.amountOut;
    }
    return { path: [...path], routes, amountOut: amount };
  };
  const done = [];
  const all = Promise.all(input.paths.map((p) => run(p).then((c) => {
    if (c) done.push(c);
  }, () => void 0)));
  if (deadline === void 0) await all;
  else await Promise.race([all, untilPassed(() => at())]);
  return [...done].sort((x, y) => x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1);
}
async function untilPassed(deadline) {
  for (; ; ) {
    const left = deadline() - Date.now();
    if (left <= 0) return;
    await new Promise((resolve) => setTimeout(resolve, Math.min(left, 2147483647)));
  }
}
function hopMinOut(expectedOut, hops, slippageBps) {
  let v = expectedOut;
  for (let i = 0; i < hops; i++) v = v * BigInt(1e4 - slippageBps) / 10000n;
  return v;
}
function hopStillHolds(plannedIn, plannedOut, actualIn, freshOut, slippageBps) {
  if (plannedIn <= 0n || actualIn <= 0n) return false;
  const scaled2 = plannedOut * actualIn / plannedIn;
  return freshOut >= scaled2 * BigInt(1e4 - slippageBps) / 10000n;
}
function hopBeatsBest(chainNet, bestNet) {
  if (bestNet === null || bestNet <= 0n) return chainNet > 0n && chainNet > (bestNet ?? 0n);
  return chainNet * 10000n > bestNet * (10000n + XHOP_MIN_GAIN_BPS);
}
function hopRouteLabel(routes) {
  return `${routes.length}\u6BB5\uFF08${routes.map((r) => r.label).join(" \u2192 ")}\uFF09`;
}
function xhopNote(routes, transactions, symbolOf = (t) => t) {
  const hops = routes.length;
  const middles = routes.slice(0, -1).map((r) => symbolOf(r.tokenOut)).join("\u30FB");
  return `${hops}\u6BB5\u306B\u5206\u3051\u3066\u4EA4\u63DB\u3057\u307E\u3059\uFF08\u53D6\u5F15${transactions}\u56DE\u30FB\u5404\u6BB5\u306B\u6700\u4F4E\u53D7\u53D6\u304C\u3042\u308A\u307E\u3059\uFF09\u3002\u9014\u4E2D\u3067\u6B62\u307E\u308B\u3068\u3001\u9014\u4E2D\u306E${middles}\u3092\u6301\u3063\u305F\u307E\u307E\u306B\u306A\u308A\u307E\u3059\u3002`;
}

// ../engine/crosschain.ts
var CROSSCHAIN_DEFAULT_SLIPPAGE_BPS = 50;
var CROSSCHAIN_GAS_UNITS = Object.freeze({
  approve: 60000n,
  v2Swap1: 200000n,
  v2Swap2: 320000n,
  v3Swap1: 220000n,
  v3Swap2: 350000n,
  /** UniversalRouter V4_SWAP through one pool, plus the Permit2.approve that precedes it. */
  v4Swap1: 320000n,
  /** LBRouter swapExactTokensForTokens through one or two Liquidity Book pools (each walks its bins; a wide move costs more). */
  lbSwap1: 230000n,
  lbSwap2: 380000n,
  /** Blackhole RouterV2 through one v2 pool: a router, a helper and one pool, with its fee accounting. */
  blackholeSwap1: 260000n,
  /** A router of a concentrated-liquidity fork (SushiSwap V3, Ramses and Algebra families) through one or two pools. */
  clammSwap1: 230000n,
  clammSwap2: 360000n,
  /** Curve exchange on one pool (meta and lending pools through exchange_underlying cost more, so the larger figure is used). */
  curveSwap1: 300000n,
  /** LitePSM sellGem/buyGem: two token transfers and a fee branch; Sky's USDS wrapper adds a join and an exit, so the larger figure is used. */
  psmSwap: 230000n,
  cctpBurn: 250000n,
  cctpMint: 200000n,
  /** Across SpokePool.deposit: a token transfer in, a counter and one event. */
  acrossDeposit: 200000n,
  /** WETH9 deposit(): a balance write and one event. */
  wrap: 45000n
});
var CROSSCHAIN_TIME_ESTIMATE_SECONDS = Object.freeze({ fast: 60, standard: 1200, perSwap: 15 });
var CROSSCHAIN_GAS_DIVERGENCE_FACTOR = 2n;
var GAS_QUOTE_REFERENCE_WEI = 10n ** 15n;
var MAX_SAME_CHAIN_CANDIDATES = 3;
var CROSSCHAIN_WRAPPED_NATIVE = Object.freeze({
  1: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  10: "0x4200000000000000000000000000000000000006",
  56: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c",
  137: "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270",
  8453: "0x4200000000000000000000000000000000000006",
  42161: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1",
  43114: "0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7",
  84532: "0x4200000000000000000000000000000000000006",
  // 2026-12-03: symbol, decimals and WETH9 deposit/withdraw checked on two public RPCs per chain.
  100: "0xe91d153e0b41518a2ce8dd3d7944fa863463a97d",
  130: "0x4200000000000000000000000000000000000006",
  143: "0x3bd359c1119da7da1d913d1c4d2b7c461115433a",
  480: "0x4200000000000000000000000000000000000006",
  57073: "0x4200000000000000000000000000000000000006",
  59144: "0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f",
  7777777: "0x4200000000000000000000000000000000000006"
});
var NATIVE_TOKEN = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
var ERC206 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
var TRANSFER_TOPIC = id("Transfer(address,address,uint256)");
var ZERO_TOPIC = "0x" + "0".repeat(64);
var ZERO14 = "0x0000000000000000000000000000000000000000";
var norm2 = (value) => {
  try {
    if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0;
    return getAddress(value.toLowerCase()).toLowerCase();
  } catch {
    throw new Error("CROSSCHAIN_INPUT_INVALID");
  }
};
var bad = () => {
  throw new Error("CROSSCHAIN_INPUT_INVALID");
};
var routeVenueIds = (route) => route.kind === "v2" ? [...route.planner.marketIds] : route.kind === "xsplit" ? route.planner.legs.flatMap((l) => routeVenueIds(l.route)) : [route.planner.venueId];
var PLAN_HEAD_KEEP_MS = 8e3;
function liveGasPriceReader(fetchImpl = fetch) {
  return async (rpcs) => {
    if (rpcs.length < 2) throw new Error("CROSSCHAIN_GAS_UNAVAILABLE");
    const prices = await agreedAnswers(rpcs, async (endpoint, spareLeft) => {
      const v = await rpc(endpoint, "eth_gasPrice", [], fetchImpl, spareLeft ? 0 : 2);
      if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("CROSSCHAIN_GAS_UNAVAILABLE");
      return BigInt(v);
    }, () => "").catch(() => {
      throw new Error("CROSSCHAIN_GAS_UNAVAILABLE");
    });
    const max = prices.reduce((a, b2) => b2 > a ? b2 : a), min = prices.reduce((a, b2) => b2 < a ? b2 : a);
    if (min <= 0n || max > min * CROSSCHAIN_GAS_DIVERGENCE_FACTOR) throw new Error("CROSSCHAIN_GAS_UNAVAILABLE");
    return max;
  };
}
var routePoolFeeBps = (route) => route.kind === "xsplit" ? route.planner.legs.reduce((s, l) => s + routePoolFeeBps(l.route) * Number(l.amountIn), 0) / Number(route.amountIn) : route.kind === "v2" ? route.quote.legQuotes.reduce((s, l) => s + l.feeBps, 0) : route.kind === "v3split" ? Number(route.quote.legs.reduce((s, l) => s + BigInt(l.fees.reduce((x, f) => x + f, 0)) * l.amountIn, 0n) * 1000n / route.quote.amountIn) / 1e5 : route.quote.fees.reduce((s, f) => s + f, 0) / 100;
var routeGasUnits = (route) => route.kind === "xsplit" ? route.planner.legs.reduce((s, l) => s + routeGasUnits(l.route), 0n) + BigInt(Math.max(0, xsplitApprovalKeys(route).length - 1)) * CROSSCHAIN_GAS_UNITS.approve : route.kind === "v4" ? CROSSCHAIN_GAS_UNITS.v4Swap1 : route.kind === "lb" ? route.hops === 1 ? CROSSCHAIN_GAS_UNITS.lbSwap1 : CROSSCHAIN_GAS_UNITS.lbSwap2 : route.kind === "blackhole" ? CROSSCHAIN_GAS_UNITS.blackholeSwap1 : route.kind === "curve" ? CROSSCHAIN_GAS_UNITS.curveSwap1 : route.kind === "clamm" ? route.hops === 1 ? CROSSCHAIN_GAS_UNITS.clammSwap1 : CROSSCHAIN_GAS_UNITS.clammSwap2 : route.kind === "psm" ? CROSSCHAIN_GAS_UNITS.psmSwap : route.kind === "v3split" ? route.quote.legs.reduce((s, l) => s + (l.path.length === 2 ? CROSSCHAIN_GAS_UNITS.v3Swap1 : CROSSCHAIN_GAS_UNITS.v3Swap2), 0n) : route.kind === "v2" ? route.hops === 1 ? CROSSCHAIN_GAS_UNITS.v2Swap1 : CROSSCHAIN_GAS_UNITS.v2Swap2 : route.hops === 1 ? CROSSCHAIN_GAS_UNITS.v3Swap1 : CROSSCHAIN_GAS_UNITS.v3Swap2;
var applySlippage = (amount, slippageBps) => amount * BigInt(1e4 - slippageBps) / 10000n;
var MILLI = 10000000n;
var expectedCircleFee = (amount, speed, fees) => {
  const r = fees.milliBps[speed];
  if (r === void 0) throw new Error("CCTP_FEE_INVALID");
  return (amount * r + MILLI - 1n) / MILLI;
};
function approvalCall(token2, spender, amount) {
  return { to: token2, token: token2, spender, amount, data: ERC206.encodeFunctionData("approve", [spender, amount]), value: 0n };
}
function checkSlippage(slippageBps) {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("CROSSCHAIN_INPUT_INVALID");
}
async function planCrosschain(input) {
  const { from, to, v2Markets, v3Venues } = input;
  const readers = input.readers;
  const planStartedAt = Date.now();
  const searchReaders = sharedReads(readers, input.searchBudget ? Math.max(PLAN_HEAD_KEEP_MS, input.searchBudget.hardMs) : PLAN_HEAD_KEEP_MS);
  const solidlyVenues = input.solidlyVenues ?? [];
  const woofiVenues = input.woofiVenues ?? [];
  const dodoVenues = input.dodoVenues ?? [];
  const psmVenues = input.psmVenues ?? [];
  const v4Venues = input.v4Venues ?? [];
  const lbVenues = input.lbVenues ?? [];
  const blackholeVenues = input.blackholeVenues ?? [];
  const clammVenues = input.clammVenues ?? [];
  const curveVenues = input.curveVenues ?? [];
  const venueFailures = /* @__PURE__ */ new Map();
  const more = { lb: lbVenues, blackhole: blackholeVenues, clamm: clammVenues, curve: curveVenues, onVenueFailure: (failure) => {
    const prior = venueFailures.get(failure.venueId);
    if (!prior || prior.reads < failure.reads) venueFailures.set(failure.venueId, failure);
  } };
  const slippageBps = input.slippageBps ?? CROSSCHAIN_DEFAULT_SLIPPAGE_BPS;
  const approvalStepSignatures = input.atomicBatch ? 1 : 2;
  const swapApprovals = (route) => route.kind === "xsplit" ? xsplitApprovalKeys(route).length + xsplitPermitCount(route) : route.kind === "v4" ? 2 : 1;
  const swapSignatures = (route) => route.kind === "xsplit" ? input.atomicBatch ? 1 : swapApprovals(route) + route.planner.legs.length : route.kind === "v4" ? input.atomicBatch ? 1 : 3 : approvalStepSignatures;
  checkSlippage(slippageBps);
  if (typeof from.amount !== "bigint" || from.amount <= 0n || !Number.isSafeInteger(from.chainId) || !Number.isSafeInteger(to.chainId) || !Number.isSafeInteger(input.nowSeconds) || input.nowSeconds <= 0) bad();
  const nativeIn = typeof from.token === "string" && from.token.toLowerCase() === NATIVE_TOKEN;
  const wrapped = (chainId) => {
    const w = input.wrappedNative?.[chainId] ?? CROSSCHAIN_WRAPPED_NATIVE[chainId];
    return w ? norm2(w) : null;
  };
  const wrappedIn = nativeIn ? wrapped(from.chainId) : null;
  const tokenIn = norm2(nativeIn ? wrappedIn ?? NATIVE_TOKEN : from.token), tokenOut = norm2(to.token), recipient = norm2(input.recipient), account = norm2(input.account ?? input.recipient);
  if (recipient === ZERO14 || account === ZERO14) bad();
  const request = { fromChainId: from.chainId, toChainId: to.chainId, tokenIn, tokenOut, amountIn: from.amount, account, recipient, slippageBps, ...nativeIn ? { nativeIn: true } : {} };
  const rejections = [];
  const done = (candidates) => {
    const ranked = rank(candidates);
    const used = new Set(ranked.flatMap((c) => [c.sourceRoute, c.destinationRoute]).flatMap((r) => r ? routeVenueIds(r) : []));
    const unread = [...venueFailures.values()].filter((f) => !f.venueId.split("+").some((id2) => used.has(id2))).map((f) => ({ code: "CROSSCHAIN_VENUE_READ_FAILED", detail: `${f.venueId}: ${f.reason} x${f.reads}` }));
    return { request, candidates: ranked, rejections: [...rejections, ...unread] };
  };
  const reject = (code, extra = {}) => {
    rejections.push({ code, ...extra });
    return done([]);
  };
  if (nativeIn && !wrappedIn) return reject("CROSSCHAIN_NATIVE_UNSUPPORTED");
  const wrapUnits = nativeIn ? CROSSCHAIN_GAS_UNITS.wrap : 0n;
  const withWrap = (draft) => candidate(nativeIn ? { ...draft, steps: [{ kind: "wrap", chainId: from.chainId, approvals: 0, signatures: 1 }, ...draft.steps] } : draft);
  const hintMemo = /* @__PURE__ */ new Map();
  const routeHints = input.routeHints ? (q) => {
    const key = `${q.chainId}:${q.tokenIn}:${q.tokenOut}:${q.amountIn}:${q.dodoVenues ? "d" : ""}`;
    let hint = hintMemo.get(key);
    if (!hint) {
      const mine = input.routeHints(q).catch(() => null);
      hint = mine;
      hintMemo.set(key, mine);
      void mine.then((h) => {
        if (h === null && hintMemo.get(key) === mine) hintMemo.delete(key);
      });
    }
    return hint;
  } : void 0;
  const primed = /* @__PURE__ */ new Set();
  const primeV4 = (chainId, a, b2, amount) => {
    const here = v4Venues.filter((v) => v.chainId === chainId);
    const key = `${chainId}:${a}:${b2}:${amount}`;
    if (!here.length || primed.has(key)) return;
    primed.add(key);
    void quoteV4Venues(here, a, b2, amount, urgentReaders(searchReaders)).catch(() => void 0);
  };
  const routeQuotes = /* @__PURE__ */ new Map();
  const routesOn = (chainId, a, b2, amount, toAccount = true, split2 = false, observe, prime = true) => {
    const moreHere = toAccount ? more : { ...more, curve: [] };
    if (observe) {
      const dodoObs = toAccount && dodoVenues.length ? { venues: dodoVenues, trader: account } : void 0;
      const moreObs = { ...moreHere, deadlineAt: observe.deadlineAt, onVenueFailure: observe.onVenueFailure };
      return (routeHints ? hintedRoute(routeHints, v2Markets, v3Venues, a, b2, amount, searchReaders, chainId, [], solidlyVenues, woofiVenues, { parallel: input.hintParallel, v4Venues, more: moreObs }, dodoObs, psmVenues) : bestRoute(v2Markets, v3Venues, a, b2, amount, searchReaders, chainId, [], solidlyVenues, false, woofiVenues, dodoObs, psmVenues, v4Venues, [], moreObs)).catch(() => []);
    }
    const key = `${chainId}:${a}:${b2}:${amount}:${toAccount && (dodoVenues.length || curveVenues.length) ? "d" : ""}${split2 ? ":x" : ""}`;
    const dodo = toAccount && dodoVenues.length ? { venues: dodoVenues, trader: account } : void 0;
    let quote = routeQuotes.get(key);
    if (!quote && split2) {
      quote = withSplit(chainId, a, b2, amount, toAccount).catch(() => []);
      routeQuotes.set(key, quote);
    }
    if (!quote) {
      if (prime) primeV4(chainId, a, b2, amount);
      quote = (routeHints ? hintedRoute(routeHints, v2Markets, v3Venues, a, b2, amount, searchReaders, chainId, [], solidlyVenues, woofiVenues, { parallel: input.hintParallel, v4Venues, more: moreHere }, dodo, psmVenues) : bestRoute(v2Markets, v3Venues, a, b2, amount, searchReaders, chainId, [], solidlyVenues, false, woofiVenues, dodo, psmVenues, v4Venues, [], moreHere)).catch(() => []);
      routeQuotes.set(key, quote);
    }
    return quote;
  };
  const withSplit = async (chainId, a, b2, amount, toAccount) => {
    const routes = await routesOn(chainId, a, b2, amount, toAccount, false);
    if (input.crossVenueSplit === false || routes.length === 0) return routes;
    try {
      const gas = async () => {
        const gasWei2 = await gasWeiOf(chainId, rpcsFor(chainId));
        if (gasWei2 === null) return null;
        const unit = await nativeToToken(chainId, b2, GAS_QUOTE_REFERENCE_WEI);
        if (unit === null) return null;
        return (legs) => {
          const units2 = CROSSCHAIN_GAS_UNITS.approve + routeGasUnits({ kind: "xsplit", planner: { legs: legs.map((route) => ({ route, amountIn: 0n })) } });
          return units2 * gasWei2 * unit / GAS_QUOTE_REFERENCE_WEI;
        };
      };
      const found = await searchCrossVenueSplit({
        routes,
        discover: (smaller) => routesOn(chainId, a, b2, smaller, toAccount, false, void 0, false),
        tokenIn: a,
        tokenOut: b2,
        amountIn: amount,
        chainId,
        readers: searchReaders,
        gas,
        ...input.searchBudget ? { deadlineAt: planStartedAt + input.searchBudget.hardMs, softAt: planStartedAt + Math.min(input.searchBudget.softMs, input.searchBudget.hardMs) } : {},
        env: { v2Markets, v3Venues, solidlyVenues, woofiVenues, dodoVenues, v4Venues, lbVenues, clammVenues, blackholeVenues, ...toAccount ? { dodoTrader: account, curveVenues } : {}, onReadFailure: (venueId) => {
          const prior = venueFailures.get(venueId);
          venueFailures.set(venueId, { venueId, reads: (prior?.reads ?? 0) + 1, reason: "V01_PRICE_RPC_FAILED" });
        } }
      }).catch(() => null);
      if (!found) return routes;
      const gasWei = await gasWeiOf(chainId, rpcsFor(chainId));
      if (gasWei === null) return routes;
      const baseUnits = CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(routes[0]), splitUnits = CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(found);
      const extraWei = splitUnits > baseUnits ? (splitUnits - baseUnits) * gasWei : 0n;
      const extra = extraWei === 0n ? 0n : await nativeToToken(chainId, b2, extraWei);
      const bestSingle = routes.reduce((m, r) => r.amountOut > m ? r.amountOut : m, 0n);
      if (extra === null || found.amountOut - extra <= bestSingle) return routes;
      return [{ ...found, best: true }, ...routes.map((r) => ({ ...r, best: false }))];
    } catch {
      return routes;
    }
  };
  const outputToAccount = recipient === account;
  const plainQuotes = /* @__PURE__ */ new Map();
  const plainRoutesOn = (chainId, a, b2, amount) => {
    const key = `${chainId}:${a}:${b2}:${amount}`;
    let quote = plainQuotes.get(key);
    if (!quote) {
      quote = bestRoute(v2Markets, v3Venues, a, b2, amount, searchReaders, chainId, [], solidlyVenues, false, woofiVenues, void 0, psmVenues).catch(() => []);
      plainQuotes.set(key, quote);
    }
    return quote;
  };
  const gasReads = /* @__PURE__ */ new Map();
  const gasWeiOf = (chainId, rpcs) => {
    const known = input.gasPrices?.[chainId];
    if (known !== void 0) return Promise.resolve(known > 0n ? known : null);
    if (!input.readGasPrice) return Promise.resolve(null);
    let read = gasReads.get(chainId);
    if (!read) {
      const readGasPrice = input.readGasPrice;
      read = (async () => {
        try {
          const p = await readGasPrice(rpcs);
          return p > 0n ? p : null;
        } catch {
          return null;
        }
      })();
      gasReads.set(chainId, read);
      void read.then((p) => {
        if (p === null && gasReads.get(chainId) === read) gasReads.delete(chainId);
      });
    }
    return read;
  };
  const rpcsFor = (chainId) => CCTP_V2_CHAINS[chainId]?.rpcs ?? v2Markets.find((m) => m.chainId === chainId)?.rpcs ?? v3Venues.find((v) => v.chainId === chainId)?.rpcs ?? solidlyVenues.find((v) => v.chainId === chainId)?.rpcs ?? woofiVenues.find((v) => v.chainId === chainId)?.rpcs ?? dodoVenues.find((v) => v.chainId === chainId)?.rpcs ?? psmVenues.find((v) => v.chainId === chainId)?.rpcs ?? v4Venues.find((v) => v.chainId === chainId)?.rpcs ?? lbVenues.find((v) => v.chainId === chainId)?.rpcs ?? blackholeVenues.find((v) => v.chainId === chainId)?.rpcs ?? clammVenues.find((v) => v.chainId === chainId)?.rpcs ?? curveVenues.find((v) => v.chainId === chainId)?.rpcs ?? [];
  const nativeToToken = async (chainId, token2, wei) => {
    const w = wrapped(chainId);
    if (!w) return null;
    if (w === token2) return wei;
    const ref = wei < GAS_QUOTE_REFERENCE_WEI ? GAS_QUOTE_REFERENCE_WEI : wei;
    const top = (await routesOn(chainId, w, token2, ref, false, false, void 0, false))[0];
    if (!top || top.amountOut <= 0n) return null;
    return wei * top.amountOut / ref;
  };
  if (from.chainId === to.chainId) {
    if (tokenIn === tokenOut) return reject("CROSSCHAIN_SAME_TOKEN");
    if (!V2_EXECUTION_CHAIN_IDS.includes(from.chainId)) return reject("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
    const psmHere = psmVenues.filter((v) => v.chainId === from.chainId);
    const viaPsm = async () => {
      const reachable = psmCounterparts(psmHere, tokenIn);
      const hops = reachable.filter((x) => !psmHere.some((v) => v.usds && v.usds.token.toLowerCase() === x));
      if (!hops.length || reachable.includes(tokenOut)) return [];
      for (const x of hops) {
        const guess = psmGuessOut(psmHere, tokenIn, x, from.amount);
        if (guess !== null) void plainRoutesOn(from.chainId, x, tokenOut, guess);
      }
      const firsts = (await Promise.all(hops.map((x) => quotePsmVenues(psmHere, tokenIn, x, from.amount, searchReaders).catch(() => [])))).flat();
      const seconds = await Promise.all(firsts.map((q) => plainRoutesOn(from.chainId, q.tokenOut, tokenOut, q.amountOut)));
      const found = [];
      firsts.forEach((first2, i) => {
        const second = seconds[i][0];
        if (second && second.kind !== "psm" && second.amountOut > 0n) found.push({ first: unifyPsmQuote(first2), second });
      });
      found.sort((x, y) => x.second.amountOut === y.second.amountOut ? 0 : x.second.amountOut > y.second.amountOut ? -1 : 1);
      return found.slice(0, 2);
    };
    if (input.readGasPrice && !input.gasPrices) void gasWeiOf(from.chainId, rpcsFor(from.chainId));
    const psmCandidates = () => psmHere.length && input.psmTwoHop === true ? viaPsm().catch(() => []) : Promise.resolve([]);
    const budget = input.searchBudget;
    const startedAt = Date.now();
    const OBSERVE_STEP_MS = budget?.stepMs ?? 4e3;
    const sleep = (ms) => new Promise((resolve) => setTimeout(() => resolve("late"), Math.max(0, ms)));
    const left = (ms) => startedAt + ms - Date.now();
    const capped = async (read, until) => {
      if (!budget) return read;
      const r = await Promise.race([read, sleep(until - Date.now())]);
      return r === "late" ? null : r;
    };
    const unfinishedRejections = (seen2) => [...seen2.values()].map((f) => ({ code: "CROSSCHAIN_VENUE_READ_FAILED", detail: `${f.venueId}: ${f.reason} x${f.reads}` }));
    const finishSame = async (direct, composites, mode, seen2 = /* @__PURE__ */ new Map(), hopChains = []) => {
      const routes2 = direct.slice(0, MAX_SAME_CHAIN_CANDIDATES);
      const until = mode === "interim" ? Date.now() + 1e3 : startedAt + (budget?.hardMs ?? 0);
      if (mode === "final" && !routes2.length && !composites.length && !hopChains.length) return reject("CROSSCHAIN_NO_ROUTE");
      const gasPrice = await capped(gasWeiOf(from.chainId, rpcsFor(from.chainId)), until);
      const out2 = [];
      for (const route of routes2) {
        const units2 = wrapUnits + CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(route);
        const wei = gasPrice === null ? null : units2 * gasPrice;
        const inTokenOut = wei === null ? null : await capped(nativeToToken(from.chainId, tokenOut, wei), until);
        const expectedOut = route.amountOut, minOut = applySlippage(expectedOut, slippageBps);
        out2.push(withWrap({
          id: `swap:${route.id}`,
          kind: "swap",
          speed: null,
          sourceRoute: route,
          destinationRoute: null,
          ...route.kind === "xsplit" && !input.atomicBatch ? { partialFillPossible: true } : {},
          steps: [{ kind: "swap", chainId: from.chainId, approvals: swapApprovals(route), signatures: swapSignatures(route) }],
          // A split without an atomic batch sends its legs one after another, each a swap of its own.
          estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * (route.kind === "xsplit" && !input.atomicBatch ? route.planner.legs.length : 1),
          stages: { sourceSwap: { amountIn: from.amount, expectedOut, minOut }, burn: null, destinationSwap: null },
          expectedOut,
          minOut,
          fees: { sourcePoolFeeBps: routePoolFeeBps(route), destinationPoolFeeBps: null, circleExpected: 0n, circleMax: 0n, gas: { priced: inTokenOut !== null, units: { [from.chainId]: units2 }, wei: { [from.chainId]: wei }, inTokenOut } }
        }));
      }
      for (const { first: first2, second } of composites) {
        const units2 = wrapUnits + 2n * CROSSCHAIN_GAS_UNITS.approve + CROSSCHAIN_GAS_UNITS.psmSwap + routeGasUnits(second);
        const wei = gasPrice === null ? null : units2 * gasPrice;
        const inTokenOut = wei === null ? null : await capped(nativeToToken(from.chainId, tokenOut, wei), until);
        const expectedOut = second.amountOut, minOut = applySlippage(expectedOut, slippageBps);
        out2.push(withWrap({
          id: `swap:${first2.id}+${second.id}`,
          kind: "swap",
          speed: null,
          sourceRoute: second,
          destinationRoute: null,
          firstRoute: first2,
          steps: [{ kind: "psm-swap", chainId: from.chainId, approvals: 1, signatures: approvalStepSignatures }, { kind: "swap", chainId: from.chainId, approvals: 1, signatures: approvalStepSignatures }],
          estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * 2,
          stages: { sourceSwap: { amountIn: from.amount, expectedOut, minOut }, burn: null, destinationSwap: null },
          expectedOut,
          minOut,
          fees: { sourcePoolFeeBps: routePoolFeeBps(first2) + routePoolFeeBps(second), destinationPoolFeeBps: null, circleExpected: 0n, circleMax: 0n, gas: { priced: inTokenOut !== null, units: { [from.chainId]: units2 }, wei: { [from.chainId]: wei }, inTokenOut } }
        }));
      }
      if (mode === "final" && gasPrice !== null) {
        const bestNet = out2.length ? out2.reduce((m, c) => c.netOut > m ? c.netOut : m, out2[0].netOut) : null;
        for (const chain3 of hopChains) {
          const hops = chain3.routes, last2 = hops[hops.length - 1];
          const units2 = wrapUnits + hops.reduce((s, r) => s + CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(r), 0n);
          const wei = units2 * gasPrice;
          const inTokenOut = await capped(nativeToToken(from.chainId, tokenOut, wei), until);
          if (inTokenOut === null || !hopBeatsBest(last2.amountOut - inTokenOut, bestNet)) continue;
          const expectedOut = last2.amountOut, minOut = hopMinOut(expectedOut, hops.length, slippageBps);
          out2.push(withWrap({
            id: `swap:${hops.map((r) => r.id).join("+")}`,
            kind: "swap",
            speed: null,
            sourceRoute: last2,
            destinationRoute: null,
            hopRoutes: hops,
            partialFillPossible: true,
            steps: hops.map((r, k) => ({ kind: k === hops.length - 1 ? "swap" : "hop-swap", chainId: from.chainId, approvals: swapApprovals(r), signatures: swapSignatures(r) })),
            // One transaction (or one batched request) per hop, so the time is that of a swap times the hops, as for a split.
            estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * hops.length,
            stages: { sourceSwap: { amountIn: from.amount, expectedOut, minOut }, burn: null, destinationSwap: null },
            expectedOut,
            minOut,
            fees: { sourcePoolFeeBps: hops.reduce((s, r) => s + routePoolFeeBps(r), 0), destinationPoolFeeBps: null, circleExpected: 0n, circleMax: 0n, gas: { priced: true, units: { [from.chainId]: units2 }, wei: { [from.chainId]: wei }, inTokenOut } }
          }));
        }
      }
      return mode === "final" ? done(out2) : { request, candidates: rank(out2), rejections: unfinishedRejections(seen2) };
    };
    const hopCandidates = (mainDone) => hopSearch(mainDone);
    const hopSearch = async (mainDone) => {
      if (input.crossVenueHops === false || !routeHints) return [];
      const mayDelay = input.hopsMayDelay === true;
      let over = false;
      mainDone.then(() => {
        over = true;
      }, () => {
        over = true;
      });
      try {
        const hintRead = routeHints({ chainId: from.chainId, tokenIn, tokenOut, amountIn: from.amount, v2Markets, v3Venues, solidlyVenues, woofiVenues, ...outputToAccount && dodoVenues.length ? { dodoVenues } : {}, ...psmVenues.length ? { psmVenues } : {}, ...v4Venues.length ? { v4Venues } : {}, ...lbVenues.length ? { lbVenues } : {}, ...blackholeVenues.length ? { blackholeVenues } : {}, ...clammVenues.length ? { clammVenues } : {}, ...outputToAccount && curveVenues.length ? { curveVenues } : {} }).catch(() => null);
        const hint = mayDelay ? await hintRead : await Promise.race([hintRead, mainDone.then(() => sleep(HOP_HINT_GRACE_MS), () => sleep(HOP_HINT_GRACE_MS)).then(() => null)]);
        const paths = hopPaths(tokenIn, tokenOut, hint);
        if (!paths.length) return [];
        let verdict = null;
        const verdictP = routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, false).then((plain) => {
          const best = plain[0]?.amountOut ?? 0n;
          verdict = { triggered: hopTriggered(best, hint), waits: mayDelay || hopWorthWaiting(best, hint) };
          return verdict;
        });
        const early = await Promise.race([verdictP, sleep(HOP_EARLY_START_MS - (Date.now() - planStartedAt))]);
        if (early !== "late" && !early.triggered) return [];
        let deadlineAt = Math.min(Date.now() + XHOP_MAX_MS, budget ? planStartedAt + Math.min(budget.softMs, budget.hardMs) - 500 : Infinity, budget ? planStartedAt + budget.hardMs - 1500 : Infinity);
        if (budget) void verdictP.then((v) => {
          if (v.triggered && v.waits) deadlineAt = Math.max(deadlineAt, planStartedAt + budget.hardMs - 1500);
        }, () => void 0);
        const dropped = verdictP.then(async (v) => {
          if (!v.triggered) return "late";
          if (v.waits) return new Promise(() => void 0);
          await mainDone.then(() => void 0, () => void 0);
          return "late";
        }, () => "late");
        const found = await Promise.race([searchHopChains({ amountIn: from.amount, paths, deadlineAt: () => deadlineAt, quote: async (a, b2, amount, lastHop) => {
          const v = verdict;
          if (v && (!v.triggered || over && !v.waits)) throw new Error("XHOP_LATE");
          return (await routesOn(from.chainId, a, b2, amount, lastHop ? outputToAccount : true, false, void 0, false)).filter((r) => r.kind !== "xsplit");
        } }), untilPassed(() => deadlineAt + 250).then(() => []), dropped]);
        return found === "late" ? [] : found;
      } catch {
        return [];
      }
    };
    if (!budget) {
      const main2 = Promise.all([routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, true), psmCandidates()]);
      const [[direct, composites], hops] = await Promise.all([main2, hopCandidates(main2)]);
      return finishSame(direct, composites, "final", void 0, hops);
    }
    const main = Promise.all([routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, true), psmCandidates()]);
    const full = Promise.all([main, hopCandidates(main)]).then(([m, h]) => [m[0], m[1], h]);
    full.catch(() => void 0);
    const look = (until) => {
      const seen2 = /* @__PURE__ */ new Map();
      return { seen: seen2, routes: routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, false, { deadlineAt: until, onVenueFailure: (f) => {
        const prior = seen2.get(f.venueId);
        if (!prior || prior.reads < f.reads) seen2.set(f.venueId, f);
      } }) };
    };
    const softAt = Math.min(budget.softMs, budget.hardMs);
    const firstLook = Math.min(softAt, budget.firstLookMs ?? 1500);
    const softLook = look(startedAt + softAt);
    const hardLook = look(startedAt + budget.hardMs);
    const lookAt = (at2) => at2 === softAt ? softLook : at2 === budget.hardMs ? hardLook : look(startedAt + at2);
    const fullDone = full.then(() => "done", () => "done");
    let at = firstLook, current = lookAt(at);
    let routes = [], seen = current.seen;
    const first = await Promise.race([full, sleep(left(firstLook))]);
    if (first !== "late") return finishSame(first[0], first[1], "final", void 0, first[2]);
    for (; ; ) {
      const pass = await Promise.race([current.routes, fullDone]);
      if (pass === "done") break;
      routes = pass;
      seen = current.seen;
      if (routes.length || at >= budget.hardMs) break;
      at = at < softAt ? Math.min(at + OBSERVE_STEP_MS, softAt) : Math.min(at + OBSERVE_STEP_MS, budget.hardMs);
      current = lookAt(at);
    }
    if (!routes.length) {
      const only = await Promise.race([full, sleep(left(budget.hardMs))]);
      if (only === "late") {
        rejections.push({ code: "CROSSCHAIN_NO_ROUTE", detail: `search budget used; still reading: ${[...seen.keys()].join(", ") || "-"}` });
        return done([]);
      }
      return finishSame(only[0], only[1], "final", void 0, only[2]);
    }
    let interim = await finishSame(routes, [], "interim", seen);
    let shownOut = routes[0].amountOut;
    try {
      budget.onProgress?.(interim);
    } catch {
    }
    if (left(softAt) > 0) {
      const atSoft = await Promise.race([softLook.routes, fullDone]);
      if (atSoft === "done") {
        const fin = await full;
        return finishSame(fin[0], fin[1], "final", void 0, fin[2]);
      }
      if (atSoft.length && atSoft[0].amountOut > shownOut) {
        shownOut = atSoft[0].amountOut;
        interim = await finishSame(atSoft, [], "interim", softLook.seen);
        try {
          budget.onProgress?.(interim);
        } catch {
        }
      }
    }
    const last = await Promise.race([full, sleep(left(budget.hardMs))]);
    if (last !== "late") return finishSame(last[0], last[1], "final", void 0, last[2]);
    const atHard = await hardLook.routes;
    if (atHard.length && atHard[0].amountOut > shownOut) interim = await finishSame(atHard, [], "interim", hardLook.seen);
    return interim;
  }
  const out = [];
  const planCctp = async () => {
    const refuse = (code) => {
      rejections.push({ code });
    };
    const src = CCTP_V2_CHAINS[from.chainId], dst = CCTP_V2_CHAINS[to.chainId];
    if (!src || !dst) return refuse("CROSSCHAIN_BRIDGE_UNSUPPORTED");
    if (src.network !== dst.network) return refuse("CROSSCHAIN_NETWORK_MIX");
    const srcUsdc = norm2(src.usdc), dstUsdc = norm2(dst.usdc);
    const srcSwap = tokenIn !== srcUsdc, dstSwap = tokenOut !== dstUsdc;
    if (srcSwap && !V2_EXECUTION_CHAIN_IDS.includes(src.chainId) || dstSwap && !V2_EXECUTION_CHAIN_IDS.includes(dst.chainId)) return refuse("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
    try {
      await twice(() => Promise.all([verifyCctpChain(src, readers), verifyCctpChain(dst, readers)]));
    } catch {
      return refuse("CROSSCHAIN_IDENTITY_FAILED");
    }
    let fees;
    try {
      fees = typeof input.fees === "function" ? await input.fees(src, dst) : input.fees ?? await readCctpFees(src, dst);
    } catch {
      return refuse("CROSSCHAIN_FEE_UNAVAILABLE");
    }
    if (fees.sourceDomain !== src.domain || fees.destinationDomain !== dst.domain) return refuse("CROSSCHAIN_FEE_UNAVAILABLE");
    let sourceRoute = null;
    if (srcSwap) {
      sourceRoute = (await routesOn(src.chainId, tokenIn, srcUsdc, from.amount))[0] ?? null;
      if (!sourceRoute) return refuse("CROSSCHAIN_NO_SOURCE_ROUTE");
    }
    const burnExpected = sourceRoute ? sourceRoute.amountOut : from.amount;
    const burnMin = sourceRoute ? applySlippage(burnExpected, slippageBps) : from.amount;
    if (burnMin <= 0n) return refuse("CROSSCHAIN_AMOUNT_TOO_SMALL");
    const destQuotes = /* @__PURE__ */ new Map();
    const destRoutes = (amount) => {
      const k = amount.toString();
      let p = destQuotes.get(k);
      if (!p) {
        p = routesOn(dst.chainId, dstUsdc, tokenOut, amount, outputToAccount);
        destQuotes.set(k, p);
      }
      return p;
    };
    if (dstSwap) for (const speed of ["fast", "standard"]) {
      if (fees.milliBps[speed] === void 0) continue;
      try {
        const maxFeeMin = cctpMaxFee(burnMin, speed, fees), maxFee = cctpMaxFee(burnExpected, speed, fees);
        if (maxFeeMin >= burnMin || maxFee >= burnExpected) continue;
        void destRoutes(burnExpected - expectedCircleFee(burnExpected, speed, fees));
        void destRoutes(burnMin - maxFeeMin);
      } catch {
      }
    }
    const srcGasPrice = await gasWeiOf(src.chainId, src.rpcs), dstGasPrice = await gasWeiOf(dst.chainId, dst.rpcs);
    for (const speed of ["fast", "standard"]) {
      if (fees.milliBps[speed] === void 0) {
        rejections.push({ code: "CROSSCHAIN_SPEED_UNAVAILABLE", speed });
        continue;
      }
      let maxFeeMin, maxFee;
      try {
        maxFeeMin = cctpMaxFee(burnMin, speed, fees);
        maxFee = cctpMaxFee(burnExpected, speed, fees);
      } catch {
        rejections.push({ code: "CROSSCHAIN_FEE_UNAVAILABLE", speed });
        continue;
      }
      if (maxFeeMin >= burnMin || maxFee >= burnExpected) {
        rejections.push({ code: "CROSSCHAIN_AMOUNT_TOO_SMALL", speed });
        continue;
      }
      const circleExpected = expectedCircleFee(burnExpected, speed, fees);
      const expectedMinted = burnExpected - circleExpected, minMinted = burnMin - maxFeeMin;
      let destinationRoute = null, destMin = null;
      if (dstSwap) {
        destinationRoute = (await destRoutes(expectedMinted))[0] ?? null;
        if (!destinationRoute) {
          rejections.push({ code: "CROSSCHAIN_NO_DESTINATION_ROUTE", speed });
          continue;
        }
        const atMin = await destRoutes(minMinted);
        destMin = atMin.find((r) => r.id === destinationRoute.id) ?? atMin[0] ?? null;
        if (!destMin) {
          rejections.push({ code: "CROSSCHAIN_NO_DESTINATION_ROUTE", speed });
          continue;
        }
      }
      const expectedOut = destinationRoute ? destinationRoute.amountOut : expectedMinted;
      const minOut = destMin ? applySlippage(destMin.amountOut, slippageBps) : minMinted;
      const srcUnits = wrapUnits + (sourceRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(sourceRoute) : 0n) + CROSSCHAIN_GAS_UNITS.approve + CROSSCHAIN_GAS_UNITS.cctpBurn;
      const dstUnits = CROSSCHAIN_GAS_UNITS.cctpMint + (destinationRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(destinationRoute) : 0n);
      const srcWei = srcGasPrice === null ? null : srcUnits * srcGasPrice, dstWei = dstGasPrice === null ? null : dstUnits * dstGasPrice;
      let inTokenOut = null;
      if (srcWei !== null && dstWei !== null) {
        const [srcUsdcGas, dstUsdcGas] = await Promise.all([nativeToToken(src.chainId, srcUsdc, srcWei), nativeToToken(dst.chainId, dstUsdc, dstWei)]);
        if (srcUsdcGas !== null && dstUsdcGas !== null) inTokenOut = (srcUsdcGas + dstUsdcGas) * expectedOut / expectedMinted;
      }
      const steps = [];
      if (sourceRoute) steps.push({ kind: "source-swap", chainId: src.chainId, approvals: swapApprovals(sourceRoute), signatures: swapSignatures(sourceRoute) });
      steps.push({ kind: "burn", chainId: src.chainId, approvals: 1, signatures: approvalStepSignatures }, { kind: "attestation", chainId: src.chainId, approvals: 0, signatures: 0 }, { kind: "mint", chainId: dst.chainId, approvals: 0, signatures: 1 });
      if (destinationRoute) steps.push({ kind: "destination-swap", chainId: dst.chainId, approvals: swapApprovals(destinationRoute), signatures: swapSignatures(destinationRoute) });
      out.push(withWrap({
        id: `xc:${speed}:${sourceRoute?.id ?? "usdc"}>${destinationRoute?.id ?? "usdc"}`,
        kind: "bridge",
        speed,
        sourceRoute,
        destinationRoute,
        steps,
        estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS[speed] + CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * ((sourceRoute ? 1 : 0) + (destinationRoute ? 1 : 0)),
        stages: {
          sourceSwap: sourceRoute ? { amountIn: from.amount, expectedOut: burnExpected, minOut: burnMin } : null,
          burn: { amount: burnExpected, minAmount: burnMin, expectedFee: circleExpected, maxFee: maxFeeMin > maxFee ? maxFeeMin : maxFee, expectedMinted, minMinted },
          destinationSwap: destinationRoute && destMin ? { amountInExpected: expectedMinted, amountInMin: minMinted, expectedOut: destinationRoute.amountOut, minOut } : null
        },
        expectedOut,
        minOut,
        fees: { sourcePoolFeeBps: sourceRoute ? routePoolFeeBps(sourceRoute) : null, destinationPoolFeeBps: destinationRoute ? routePoolFeeBps(destinationRoute) : null, circleExpected, circleMax: maxFee, gas: { priced: inTokenOut !== null, units: { [src.chainId]: srcUnits, [dst.chainId]: dstUnits }, wei: { [src.chainId]: srcWei, [dst.chainId]: dstWei }, inTokenOut } }
      }));
    }
  };
  const planAcross = async () => {
    const options = input.across;
    if (!options) return;
    const a = ACROSS_CHAINS[from.chainId], b2 = ACROSS_CHAINS[to.chainId];
    const refuse = (code, asset) => {
      rejections.push({ code, provider: "across", ...asset ? { asset } : {} });
    };
    if (!a || !b2) return refuse("CROSSCHAIN_BRIDGE_UNSUPPORTED");
    try {
      await twice(() => Promise.all([verifyAcrossChain(a, readers), verifyAcrossChain(b2, readers)]));
    } catch {
      return refuse("CROSSCHAIN_IDENTITY_FAILED");
    }
    const readQuote = options.quote ?? liveAcrossQuoteReader();
    const srcGasPrice = await gasWeiOf(a.chainId, a.rpcs), dstGasPrice = await gasWeiOf(b2.chainId, b2.rpcs);
    for (const asset of ["WETH", "USDC"]) {
      if (!a.tokens[asset] || !b2.tokens[asset]) continue;
      const bridgeSrc = acrossTokenAddress(a, asset), bridgeDst = acrossTokenAddress(b2, asset);
      const srcSwap = tokenIn !== bridgeSrc, dstSwap = tokenOut !== bridgeDst;
      if (ACROSS_DELIVERS_NATIVE[asset] && dstSwap) continue;
      if (srcSwap && !V2_EXECUTION_CHAIN_IDS.includes(a.chainId) || dstSwap && !V2_EXECUTION_CHAIN_IDS.includes(b2.chainId)) {
        refuse("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED", asset);
        continue;
      }
      let sourceRoute = null;
      if (srcSwap) {
        sourceRoute = (await routesOn(a.chainId, tokenIn, bridgeSrc, from.amount))[0] ?? null;
        if (!sourceRoute) {
          refuse("CROSSCHAIN_NO_SOURCE_ROUTE", asset);
          continue;
        }
      }
      const depositExpected = sourceRoute ? sourceRoute.amountOut : from.amount;
      const depositMin = sourceRoute ? applySlippage(depositExpected, slippageBps) : from.amount;
      if (depositMin <= 0n) {
        refuse("CROSSCHAIN_AMOUNT_TOO_SMALL", asset);
        continue;
      }
      let quote, quoteMin;
      try {
        quote = await readQuote({ from: a, to: b2, asset, amount: depositExpected });
        quoteMin = depositMin === depositExpected ? quote : await readQuote({ from: a, to: b2, asset, amount: depositMin });
      } catch (error) {
        const code = error?.message;
        refuse(code === "ACROSS_AMOUNT_TOO_LOW" || code === "ACROSS_AMOUNT_OUT_OF_RANGE" ? code : "ACROSS_FEE_UNAVAILABLE", asset);
        continue;
      }
      const outputExpected = quote.outputAmount;
      const minOutput = applySlippage(quoteMin.outputAmount, slippageBps);
      if (minOutput <= 0n) {
        refuse("CROSSCHAIN_AMOUNT_TOO_SMALL", asset);
        continue;
      }
      let destinationRoute = null, destMin = null;
      if (dstSwap) {
        void routesOn(b2.chainId, bridgeDst, tokenOut, minOutput, outputToAccount);
        destinationRoute = (await routesOn(b2.chainId, bridgeDst, tokenOut, outputExpected, outputToAccount))[0] ?? null;
        if (!destinationRoute) {
          refuse("CROSSCHAIN_NO_DESTINATION_ROUTE", asset);
          continue;
        }
        const atMin = await routesOn(b2.chainId, bridgeDst, tokenOut, minOutput, outputToAccount);
        destMin = atMin.find((r) => r.id === destinationRoute.id) ?? atMin[0] ?? null;
        if (!destMin) {
          refuse("CROSSCHAIN_NO_DESTINATION_ROUTE", asset);
          continue;
        }
      }
      const expectedOut = destinationRoute ? destinationRoute.amountOut : outputExpected;
      const minOut = destMin ? applySlippage(destMin.amountOut, slippageBps) : minOutput;
      const srcUnits = wrapUnits + (sourceRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(sourceRoute) : 0n) + CROSSCHAIN_GAS_UNITS.approve + CROSSCHAIN_GAS_UNITS.acrossDeposit;
      const dstUnits = destinationRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(destinationRoute) : 0n;
      const srcWei = srcGasPrice === null ? null : srcUnits * srcGasPrice, dstWei = dstUnits === 0n ? 0n : dstGasPrice === null ? null : dstUnits * dstGasPrice;
      let inTokenOut = null;
      if (srcWei !== null && dstWei !== null) {
        const [srcInBridge, dstInOut] = await Promise.all([nativeToToken(a.chainId, bridgeSrc, srcWei), dstWei === 0n ? Promise.resolve(0n) : nativeToToken(b2.chainId, tokenOut, dstWei)]);
        if (srcInBridge !== null && dstInOut !== null) inTokenOut = srcInBridge * expectedOut / outputExpected + dstInOut;
      }
      const steps = [];
      if (sourceRoute) steps.push({ kind: "source-swap", chainId: a.chainId, approvals: swapApprovals(sourceRoute), signatures: swapSignatures(sourceRoute) });
      steps.push({ kind: "across-deposit", chainId: a.chainId, approvals: 1, signatures: approvalStepSignatures }, { kind: "across-fill", chainId: b2.chainId, approvals: 0, signatures: 0 });
      if (destinationRoute) steps.push({ kind: "destination-swap", chainId: b2.chainId, approvals: swapApprovals(destinationRoute), signatures: swapSignatures(destinationRoute) });
      out.push(withWrap({
        id: `ac:${asset.toLowerCase()}:${sourceRoute?.id ?? "direct"}>${destinationRoute?.id ?? "direct"}`,
        kind: "across",
        speed: null,
        sourceRoute,
        destinationRoute,
        steps,
        estimatedSeconds: Math.max(5, quote.estimatedFillTimeSec) + CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * ((sourceRoute ? 1 : 0) + (destinationRoute ? 1 : 0)),
        stages: {
          sourceSwap: sourceRoute ? { amountIn: from.amount, expectedOut: depositExpected, minOut: depositMin } : null,
          burn: null,
          destinationSwap: destinationRoute && destMin ? { amountInExpected: outputExpected, amountInMin: minOutput, expectedOut: destinationRoute.amountOut, minOut } : null,
          across: { asset, deliversNative: ACROSS_DELIVERS_NATIVE[asset], sourceToken: bridgeSrc, destinationToken: bridgeDst, amount: depositExpected, minAmount: depositMin, outputAmount: outputExpected, minOutput, quoteTimestamp: quote.quoteTimestamp, fillDeadline: quote.fillDeadline }
        },
        expectedOut,
        minOut,
        fees: {
          sourcePoolFeeBps: sourceRoute ? routePoolFeeBps(sourceRoute) : null,
          destinationPoolFeeBps: destinationRoute ? routePoolFeeBps(destinationRoute) : null,
          circleExpected: 0n,
          circleMax: 0n,
          across: { asset, totalRelayFee: quote.totalRelayFee, lpFee: quote.lpFee, relayerFee: quote.relayerFee },
          gas: { priced: inTokenOut !== null, units: { [a.chainId]: srcUnits, [b2.chainId]: dstUnits }, wei: { [a.chainId]: srcWei, [b2.chainId]: dstWei }, inTokenOut }
        }
      }));
    }
  };
  await planCctp();
  await planAcross();
  if (!out.length && !rejections.length) rejections.push({ code: "CROSSCHAIN_NO_ROUTE" });
  return done(out);
}
function candidate(draft) {
  const byChain = {};
  let total = 0;
  for (const s of draft.steps) {
    byChain[s.chainId] = (byChain[s.chainId] ?? 0) + s.signatures;
    total += s.signatures;
  }
  const gas = draft.fees.gas;
  return { ...draft, signatures: { byChain, total }, netOut: draft.expectedOut - (gas.inTokenOut ?? 0n), gasNotPriced: !gas.priced };
}
function compareCandidates(x, y) {
  if (x.netOut !== y.netOut) return x.netOut > y.netOut ? -1 : 1;
  if (x.signatures.total !== y.signatures.total) return x.signatures.total - y.signatures.total;
  if (x.estimatedSeconds !== y.estimatedSeconds) return x.estimatedSeconds - y.estimatedSeconds;
  return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
}
var CROSSCHAIN_NEAR_BEST_BPS = 10n;
function rankCandidates(list) {
  const sorted = [...list].sort(compareCandidates);
  if (sorted.length < 2) return sorted;
  const best = sorted[0].netOut;
  const near = sorted.filter((c) => c.netOut * 10000n >= best * (10000n - CROSSCHAIN_NEAR_BEST_BPS));
  const lead = near.reduce((a, c) => c.estimatedSeconds < a.estimatedSeconds ? c : a);
  return [lead, ...sorted.filter((c) => c !== lead)];
}
var rank = rankCandidates;
var twice = async (check) => {
  try {
    return await check();
  } catch {
    return await check();
  }
};
var CROSSCHAIN_PRACTICAL_SECONDS = 300;
function practicalCandidates(plan) {
  const quick = plan.candidates.filter((c) => c.estimatedSeconds <= CROSSCHAIN_PRACTICAL_SECONDS);
  return quick.length ? { ...plan, candidates: quick } : plan;
}
function plannedMiddles(route, tokenIn, tokenOut) {
  const paths = route.kind === "xsplit" ? route.planner.legs.flatMap((l) => [l.route.kind === "v2" ? l.route.quote.path : l.route.planner.path]) : route.kind === "v3split" ? route.planner.legs.map((l) => l.path) : route.kind === "v2" ? [route.quote.path] : [route.planner.path];
  return [...new Set(paths.flat().map(norm2))].filter((t) => t !== tokenIn && t !== tokenOut);
}
async function buildSwapStep(input) {
  const slippageBps = input.slippageBps ?? CROSSCHAIN_DEFAULT_SLIPPAGE_BPS;
  checkSlippage(slippageBps);
  if (typeof input.amountIn !== "bigint" || input.amountIn <= 0n) bad();
  if (!V2_EXECUTION_CHAIN_IDS.includes(input.chainId)) throw new Error("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
  const tokenIn = norm2(input.tokenIn), tokenOut = norm2(input.tokenOut), recipient = norm2(input.recipient);
  const solidlyVenues = input.solidlyVenues ?? [], woofiVenues = input.woofiVenues ?? [];
  const dodoVenues = input.dodoVenues ?? [];
  const psmVenues = input.psmVenues ?? [];
  const v4Venues = input.v4Venues ?? [];
  const more = { lb: input.lbVenues ?? [], blackhole: input.blackholeVenues ?? [], clamm: input.clammVenues ?? [], curve: input.sender !== void 0 && norm2(input.sender) === recipient ? input.curveVenues ?? [] : [] };
  const v4Named = input.route?.kind === "v4" ? [input.route.planner.key] : [];
  const sender = input.sender === void 0 ? null : norm2(input.sender);
  const plannedPools = input.route?.kind === "dodo" ? input.route.planner.legs.map((l) => l.pool) : void 0;
  const dodo = dodoVenues.length && sender !== null && sender === recipient ? { venues: dodoVenues, trader: sender, ...plannedPools ? { pools: plannedPools } : {} } : void 0;
  const planned = input.route;
  if (planned?.kind === "xsplit") return buildXSplitStep(input, planned, slippageBps);
  const routes = input.trustedRoute && planned ? [planned] : await bestRoute(input.v2Markets, input.v3Venues, tokenIn, tokenOut, input.amountIn, input.readers, input.chainId, planned ? plannedMiddles(planned, tokenIn, tokenOut) : [], solidlyVenues, false, woofiVenues, dodo, psmVenues, v4Venues, v4Named, more);
  if (!routes.length) throw new Error("CROSSCHAIN_NO_ROUTE");
  const route = planned ? routes.find((r) => r.id === planned.id) : routes[0];
  if (!route) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
  if (planned?.kind === "v4" && (route.kind !== "v4" || route.planner.poolId !== planned.planner.poolId)) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
  const { amountIn, readers, nowSeconds } = input;
  if (route.planner.kind === "v2") {
    const ids = route.planner.marketIds;
    const legs = ids.map((mid) => input.v2Markets.find((m) => m.id === mid && m.chainId === input.chainId));
    if (legs.some((l) => !l)) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildV2RoutePlan({ legs, tokenIn, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateV2RoutePlan(plan2, readers);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "v2", plan: plan2 } };
  }
  if (route.planner.kind === "solidly") {
    const planner = route.planner;
    if (planned && planned.planner.kind === "solidly") {
      const was = planned.planner.routes, now = planner.routes;
      if (was.length !== now.length || was.some((l, i) => l.from.toLowerCase() !== now[i].from.toLowerCase() || l.to.toLowerCase() !== now[i].to.toLowerCase() || l.stable !== now[i].stable || l.factory.toLowerCase() !== now[i].factory.toLowerCase() || l.tickSpacing !== now[i].tickSpacing)) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue2 = solidlyVenues.find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildSolidlySwapPlan({ venue: venue2, routes: planner.routes, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateSolidlySwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "solidly", plan: plan2 } };
  }
  if (route.planner.kind === "woofi") {
    const planner = route.planner;
    const venue2 = woofiVenues.find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildWoofiSwapPlan({ venue: venue2, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateWoofiSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "woofi", plan: plan2 } };
  }
  if (route.planner.kind === "lb") {
    const planner = route.planner;
    if (planned && planned.planner.kind === "lb") {
      const was = planned.planner.legs, now = planner.legs;
      if (was.length !== now.length || was.some((l, i) => l.pair.toLowerCase() !== now[i].pair.toLowerCase() || l.binStep !== now[i].binStep || l.version !== now[i].version || l.from.toLowerCase() !== now[i].from.toLowerCase() || l.to.toLowerCase() !== now[i].to.toLowerCase())) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue2 = (input.lbVenues ?? []).find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildLbSwapPlan({ venue: venue2, legs: planner.legs, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateLbSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "lb", plan: plan2 } };
  }
  if (route.planner.kind === "blackhole") {
    const planner = route.planner;
    if (planned && planned.planner.kind === "blackhole" && planned.planner.pair.toLowerCase() !== planner.pair.toLowerCase()) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    const venue2 = (input.blackholeVenues ?? []).find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildBlackholeSwapPlan({ venue: venue2, stable: planner.stable, pair: planner.pair, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateBlackholeSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "blackhole", plan: plan2 } };
  }
  if (route.planner.kind === "clamm") {
    const planner = route.planner;
    if (planned && planned.planner.kind === "clamm") {
      const was = planned.planner.legs, now = planner.legs;
      if (was.length !== now.length || was.some((l, i) => l.pool.toLowerCase() !== now[i].pool.toLowerCase() || l.param !== now[i].param || l.from.toLowerCase() !== now[i].from.toLowerCase() || l.to.toLowerCase() !== now[i].to.toLowerCase())) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue2 = (input.clammVenues ?? []).find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildClammSwapPlan({ venue: venue2, legs: planner.legs, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateClammSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "clamm", plan: plan2 } };
  }
  if (route.planner.kind === "curve") {
    const planner = route.planner;
    if (planned && planned.planner.kind === "curve" && planned.planner.pool.toLowerCase() !== planner.pool.toLowerCase()) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    const venue2 = (input.curveVenues ?? []).find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2 || sender === null) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildCurveSwapPlan({ venue: venue2, pool: planner.pool, tokenIn, tokenOut, amountIn, slippageBps, recipient, sender, readers, expect: { i: planner.i, j: planner.j, underlying: planner.underlying, family: planner.family } });
    await revalidateCurveSwapPlan(plan2, readers);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "curve", plan: plan2 } };
  }
  if (route.planner.kind === "v4") {
    const planner = route.planner;
    const venue2 = v4Venues.find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildV4SwapPlan({ venue: venue2, key: planner.key, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateV4SwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), permit: { ...plan2.permit }, expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "v4", plan: plan2 } };
  }
  if (route.planner.kind === "dodo") {
    const planner = route.planner;
    const venue2 = dodoVenues.find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2 || sender === null) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildDodoSwapPlan({ venue: venue2, legs: planner.legs, amountIn, slippageBps, recipient, sender, nowSeconds, readers });
    await revalidateDodoSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "dodo", plan: plan2 } };
  }
  if (route.planner.kind === "psm") {
    const planner = route.planner;
    if (planned && planned.planner.kind === "psm") {
      const was = planned.planner;
      if (was.venueId !== planner.venueId || was.leg.from.toLowerCase() !== planner.leg.from.toLowerCase() || was.leg.to.toLowerCase() !== planner.leg.to.toLowerCase()) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue2 = psmVenues.find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildPsmSwapPlan({ venue: venue2, leg: planner.leg, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidatePsmSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "psm", plan: plan2 } };
  }
  if (route.planner.kind === "v3split") {
    const planner = route.planner;
    const venue2 = input.v3Venues.find((v) => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue2) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan2 = await buildV3SplitSwapPlan({ venue: venue2, legs: planner.legs, slippageBps, recipient, nowSeconds, readers });
    await revalidateV3SplitSwapPlan(plan2, readers, nowSeconds);
    return { chainId: plan2.chainId, calls: [{ to: plan2.swap.to, data: plan2.swap.data, value: 0n }], approval: approvalCall(plan2.approval.token, plan2.approval.spender, plan2.approval.amount), expectedOut: plan2.expectedOut, minOut: plan2.amountOutMin, plan: { kind: "v3split", plan: plan2 } };
  }
  const { venueId, path, fees } = route.planner;
  const venue = input.v3Venues.find((v) => v.id === venueId && v.chainId === input.chainId);
  if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
  const plan = await buildV3SwapPlan({ venue, path, fees, amountIn, slippageBps, recipient, nowSeconds, readers });
  await revalidateV3SwapPlan(plan, readers, nowSeconds);
  return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "v3", plan } };
}
var LEG_GONE = /(?:_POOL_NOT_FOUND|_IDENTITY_MISMATCH|_POOL_NOT_REGISTERED|_ROUTE_INVALID|_QUOTE_REJECTED|ORACLE_STALE|POOL_PAUSED)$/;
function builtPools(step) {
  switch (step.kind) {
    case "v2":
      return step.plan.route.legs.map((l) => l.pair.toLowerCase());
    case "v4":
      return [step.plan.route.poolId.toLowerCase()];
    case "v3":
    case "v3split":
    case "solidly":
    case "woofi":
    case "dodo":
    case "lb":
    case "blackhole":
    case "clamm":
    case "curve":
      return step.plan.route.pools.map((p) => p.toLowerCase());
    default:
      return null;
  }
}
async function buildXSplitStep(input, planned, slippageBps) {
  const changed = () => new Error("CROSSCHAIN_ROUTE_CHANGED");
  const tokenIn = norm2(input.tokenIn), tokenOut = norm2(input.tokenOut), recipient = norm2(input.recipient);
  const legs = planned.planner.legs;
  const from = input.legsFrom ?? 0;
  if (legs.length < 2 || legs.length > XSPLIT_MAX_LEGS || !Number.isInteger(from) || from < 0 || from >= legs.length) throw changed();
  if (norm2(planned.tokenIn) !== tokenIn || norm2(planned.tokenOut) !== tokenOut || planned.amountIn !== input.amountIn || planned.chainId !== input.chainId) throw changed();
  if (legs.reduce((s, l) => s + l.amountIn, 0n) !== planned.amountIn || legs.some((l) => l.amountIn <= 0n || l.route.amountIn !== l.amountIn || norm2(l.route.tokenIn) !== tokenIn || norm2(l.route.tokenOut) !== tokenOut)) throw changed();
  const flat = legs.flatMap((l) => legPools(l.route));
  if (new Set(flat).size !== flat.length) throw changed();
  const sender = input.sender === void 0 ? null : norm2(input.sender);
  if (legs.some((l) => l.route.kind === "dodo" || l.route.kind === "curve") && (sender === null || sender !== recipient)) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
  const todo = legs.slice(from);
  const steps = await Promise.all(todo.map(async (leg) => {
    let step;
    try {
      step = await buildSwapStep({ ...input, amountIn: leg.amountIn, route: leg.route, trustedRoute: true, slippageBps });
    } catch (error) {
      throw error instanceof Error && LEG_GONE.test(error.message) ? changed() : error;
    }
    const pools = builtPools(step.plan), want = legPools(leg.route);
    if (!pools || pools.length !== want.length || pools.some((p, i) => p !== want[i])) throw changed();
    if (step.calls.length !== 1 || !step.approval) throw changed();
    return { route: leg.route, step };
  }));
  const approvals = /* @__PURE__ */ new Map(), permits = /* @__PURE__ */ new Map();
  for (const { step } of steps) {
    const a = step.approval, key = `${a.token.toLowerCase()}|${a.spender.toLowerCase()}`;
    const have = approvals.get(key);
    approvals.set(key, approvalCall(a.token, a.spender, (have?.amount ?? 0n) + a.amount));
    const p = step.permit;
    if (p) {
      const pk = `${p.token.toLowerCase()}|${p.spender.toLowerCase()}`, hp = permits.get(pk);
      const amount = (hp?.amount ?? 0n) + p.amount, expiration = Math.max(hp?.expiration ?? 0, p.expiration);
      permits.set(pk, { to: V4_PERMIT2, data: v4PermitApproveData(p.token, p.spender, amount, expiration), value: 0n, token: p.token, spender: p.spender, amount, expiration });
    }
  }
  const expectedOut = steps.reduce((s, x) => s + x.step.expectedOut, 0n), minOut = steps.reduce((s, x) => s + x.step.minOut, 0n);
  return {
    chainId: input.chainId,
    calls: steps.map((x) => x.step.calls[0]),
    approvals: [...approvals.values()],
    ...permits.size ? { permits: [...permits.values()] } : {},
    expectedOut,
    minOut,
    plan: { kind: "xsplit", plan: { chainId: input.chainId, legsFrom: from, legs: steps, expectedOut, amountOutMin: minOut, partialFillPossible: true } }
  };
}
function buildSourceSwapStep(input) {
  const token2 = input.bridgeToken ?? CCTP_V2_CHAINS[input.chainId]?.usdc;
  if (!token2) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  return buildSwapStep({ ...input, tokenOut: token2, recipient: input.account, sender: input.account });
}
async function buildBurnStep(input) {
  const plan = await buildCctpBurnPlan({ from: input.from, to: input.to, amount: input.amount, recipient: input.mintRecipient, burner: input.account, speed: input.speed, nowSeconds: input.nowSeconds, readers: input.readers, fees: input.fees });
  return {
    chainId: plan.sourceChainId,
    calls: [{ to: plan.burn.to, data: plan.burn.data, value: 0n }],
    approval: { to: plan.approval.to, data: plan.approval.data, value: 0n, token: plan.approval.to, spender: plan.approval.spender, amount: plan.approval.amount },
    expectedOut: plan.amount - expectedCircleFee(plan.amount, plan.speed, input.fees),
    minOut: plan.minReceived,
    plan
  };
}
async function buildMintStep(input) {
  const plan = await buildCctpMintPlan({ to: input.to, message: input.attested.message, attestation: input.attested.attestation, readers: input.readers, plan: input.burnPlan });
  return { chainId: plan.chainId, calls: [{ to: plan.mint.to, data: plan.mint.data, value: 0n }], expectedOut: plan.expectedMinted, minOut: plan.expectedMinted, plan };
}
function usdcMintedFromLogs(logs, usdc, holder) {
  const token2 = norm2(usdc), to = "0x" + "0".repeat(24) + norm2(holder).slice(2);
  let total = 0n;
  for (const l of logs) {
    if (l.address.toLowerCase() !== token2 || l.topics.length !== 3 || l.topics[0].toLowerCase() !== TRANSFER_TOPIC || l.topics[1].toLowerCase() !== ZERO_TOPIC || l.topics[2].toLowerCase() !== to) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(l.data)) throw new Error("CROSSCHAIN_INPUT_INVALID");
    total += BigInt(l.data);
  }
  return total;
}
async function buildDestinationSwapStep(input) {
  const bridged = input.bridgeToken ?? CCTP_V2_CHAINS[input.chainId]?.usdc;
  if (!bridged) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  if (typeof input.mintedAmount !== "bigint" || input.mintedAmount <= 0n) bad();
  if (norm2(input.tokenOut) === norm2(bridged)) return { chainId: input.chainId, calls: [], expectedOut: input.mintedAmount, minOut: input.mintedAmount, plan: { kind: "none" } };
  return buildSwapStep({ chainId: input.chainId, tokenIn: bridged, tokenOut: input.tokenOut, amountIn: input.mintedAmount, recipient: input.recipient, slippageBps: input.slippageBps, nowSeconds: input.nowSeconds, readers: input.readers, v2Markets: input.v2Markets, v3Venues: input.v3Venues, solidlyVenues: input.solidlyVenues, woofiVenues: input.woofiVenues, dodoVenues: input.dodoVenues, psmVenues: input.psmVenues, v4Venues: input.v4Venues, lbVenues: input.lbVenues, blackholeVenues: input.blackholeVenues, clammVenues: input.clammVenues, curveVenues: input.curveVenues, sender: input.sender, route: input.route });
}
async function buildAcrossDepositStep(input) {
  const plan = await buildAcrossDepositPlan(input);
  return {
    chainId: plan.originChainId,
    calls: [{ to: plan.deposit.to, data: plan.deposit.data, value: 0n }],
    approval: { to: plan.approval.to, data: plan.approval.data, value: 0n, token: plan.approval.to, spender: plan.approval.spender, amount: plan.approval.amount },
    expectedOut: plan.outputAmount,
    minOut: plan.minReceived,
    plan
  };
}
var acrossRecipientFor = (request, asset) => {
  const chain3 = ACROSS_CHAINS[request.toChainId];
  if (!chain3) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  return norm2(request.tokenOut) === acrossTokenAddress(chain3, asset) ? request.recipient : request.account;
};
var mintRecipientFor = (request) => {
  const chain3 = CCTP_V2_CHAINS[request.toChainId];
  if (!chain3) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  return norm2(request.tokenOut) === norm2(chain3.usdc) ? request.recipient : request.account;
};
var CROSSCHAIN_STATE_SCHEMA = "realdex.crosschain-state.v1";
function newCrosschainState(plan, chosen, createdAt) {
  const r = plan.request;
  return {
    schema: CROSSCHAIN_STATE_SCHEMA,
    request: { fromChainId: r.fromChainId, toChainId: r.toChainId, tokenIn: r.tokenIn, tokenOut: r.tokenOut, amountIn: r.amountIn.toString(), account: r.account, recipient: r.recipient, slippageBps: r.slippageBps, ...r.nativeIn ? { nativeIn: true } : {} },
    speed: chosen.speed,
    candidateId: chosen.id,
    createdAt,
    steps: chosen.steps.map((s) => ({ kind: s.kind, chainId: s.chainId, status: "pending", approvalTxHash: null, txHash: null, amountIn: null, amountOut: null })),
    attestation: null,
    across: null
  };
}
var nextCrosschainStep = (state) => {
  const index = state.steps.findIndex((s) => s.status !== "confirmed");
  return index < 0 ? null : { index, step: state.steps[index] };
};
var HASH2 = /^0x[0-9a-f]{64}$/i;
var HEX = /^0x(?:[0-9a-f]{2})+$/i;
var DEC2 = /^(0|[1-9][0-9]*)$/;
var STATUS_ORDER = { pending: 0, submitted: 1, confirmed: 2 };
function isAcrossRecord(r) {
  return !!r && (r.asset === "WETH" || r.asset === "USDC") && DEC2.test(r.depositId) && HASH2.test(r.relayHash) && DEC2.test(r.inputAmount) && DEC2.test(r.outputAmount) && Number.isSafeInteger(r.quoteTimestamp) && r.quoteTimestamp > 0 && Number.isSafeInteger(r.fillDeadline) && r.fillDeadline > r.quoteTimestamp && BigInt(r.outputAmount) > 0n && BigInt(r.outputAmount) < BigInt(r.inputAmount);
}
function advanceCrosschainState(state, index, patch) {
  const fail3 = () => {
    throw new Error("CROSSCHAIN_STATE_INVALID");
  };
  const step = state.steps[index];
  if (!step) return fail3();
  if (state.steps.slice(0, index).some((s) => s.status !== "confirmed")) return fail3();
  const next = { ...step };
  if (patch.status !== void 0) {
    if (STATUS_ORDER[patch.status] === void 0 || STATUS_ORDER[patch.status] < STATUS_ORDER[step.status]) return fail3();
    next.status = patch.status;
  }
  if (patch.approvalTxHash !== void 0) {
    if (!HASH2.test(patch.approvalTxHash)) return fail3();
    next.approvalTxHash = patch.approvalTxHash.toLowerCase();
  }
  if (patch.permitTxHash !== void 0) {
    if (!HASH2.test(patch.permitTxHash)) return fail3();
    next.permitTxHash = patch.permitTxHash.toLowerCase();
  }
  if (patch.txHash !== void 0) {
    if (!HASH2.test(patch.txHash)) return fail3();
    next.txHash = patch.txHash.toLowerCase();
  }
  if (patch.legTxHashes !== void 0) {
    if (patch.legTxHashes.length > XSPLIT_MAX_LEGS || patch.legTxHashes.some((h) => !HASH2.test(h)) || (step.legTxHashes?.length ?? 0) > patch.legTxHashes.length) return fail3();
    next.legTxHashes = patch.legTxHashes.map((h) => h.toLowerCase());
  }
  if (patch.amountIn !== void 0) {
    if (patch.amountIn < 0n) return fail3();
    next.amountIn = patch.amountIn.toString();
  }
  if (patch.amountOut !== void 0) {
    if (patch.amountOut < 0n) return fail3();
    next.amountOut = patch.amountOut.toString();
  }
  let attestation = state.attestation;
  if (patch.attestation !== void 0) {
    if (step.kind !== "attestation" || !HEX.test(patch.attestation.message) || !HEX.test(patch.attestation.attestation) || typeof patch.attestation.eventNonce !== "string") return fail3();
    attestation = { message: patch.attestation.message.toLowerCase(), attestation: patch.attestation.attestation.toLowerCase(), eventNonce: patch.attestation.eventNonce };
  }
  let across = state.across;
  if (patch.across !== void 0) {
    if (step.kind !== "across-deposit" || !isAcrossRecord(patch.across)) return fail3();
    across = { ...patch.across, relayHash: patch.across.relayHash.toLowerCase() };
  }
  if (next.status !== "pending" && step.kind !== "attestation" && step.kind !== "across-fill" && next.txHash === null) return fail3();
  if (next.status === "confirmed" && (step.kind === "attestation" ? attestation === null : step.kind === "across-deposit" ? across === null || next.amountOut === null : next.amountOut === null)) return fail3();
  const steps = state.steps.map((s, i) => i === index ? next : s);
  return { ...state, steps, attestation, across };
}
function parseCrosschainState(input) {
  const fail3 = () => {
    throw new Error("CROSSCHAIN_STATE_INVALID");
  };
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return fail3();
    }
  }
  const obj = (v, keys) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail3();
    const o = v;
    if (Object.keys(o).length !== keys.length || keys.some((k) => !(k in o))) return fail3();
    return o;
  };
  const legacy = !!value && typeof value === "object" && !Array.isArray(value) && !("across" in value);
  const s = obj(value, legacy ? ["schema", "request", "speed", "candidateId", "createdAt", "steps", "attestation"] : ["schema", "request", "speed", "candidateId", "createdAt", "steps", "attestation", "across"]);
  const hasNative = !!s.request && typeof s.request === "object" && !Array.isArray(s.request) && "nativeIn" in s.request;
  const r = obj(s.request, hasNative ? ["fromChainId", "toChainId", "tokenIn", "tokenOut", "amountIn", "account", "recipient", "slippageBps", "nativeIn"] : ["fromChainId", "toChainId", "tokenIn", "tokenOut", "amountIn", "account", "recipient", "slippageBps"]);
  if (hasNative && r.nativeIn !== true) return fail3();
  const addr = (v) => typeof v === "string" && /^0x[0-9a-f]{40}$/.test(v) ? v : fail3();
  const int = (v) => Number.isSafeInteger(v) && v >= 0 ? v : fail3();
  const dec = (v) => typeof v === "string" && DEC2.test(v) ? v : fail3();
  const decOrNull = (v) => v === null ? null : dec(v);
  const hashOrNull = (v) => v === null ? null : typeof v === "string" && /^0x[0-9a-f]{64}$/.test(v) ? v : fail3();
  if (s.schema !== CROSSCHAIN_STATE_SCHEMA || s.speed !== null && s.speed !== "fast" && s.speed !== "standard" || typeof s.candidateId !== "string" || !Array.isArray(s.steps) || s.steps.length < 1 || s.steps.length > 6) return fail3();
  const kinds = ["wrap", "swap", "psm-swap", "hop-swap", "source-swap", "burn", "attestation", "mint", "destination-swap", "across-deposit", "across-fill"];
  let seenOpen = false;
  const steps = s.steps.map((raw) => {
    const stepKeys = ["kind", "chainId", "status", "approvalTxHash", "txHash", "amountIn", "amountOut"];
    const hasPermit = !!raw && typeof raw === "object" && "permitTxHash" in raw;
    const hasLegs = !!raw && typeof raw === "object" && "legTxHashes" in raw;
    const o = obj(raw, [...stepKeys, ...hasPermit ? ["permitTxHash"] : [], ...hasLegs ? ["legTxHashes"] : []]);
    if (hasLegs && (!Array.isArray(o.legTxHashes) || o.legTxHashes.length > XSPLIT_MAX_LEGS || o.legTxHashes.some((h) => typeof h !== "string" || !/^0x[0-9a-f]{64}$/.test(h)))) return fail3();
    if (typeof o.kind !== "string" || !kinds.includes(o.kind) || o.status !== "pending" && o.status !== "submitted" && o.status !== "confirmed") return fail3();
    if (o.status !== "confirmed") {
      if (seenOpen && o.status !== "pending") fail3();
      seenOpen = true;
    } else if (seenOpen) fail3();
    return { kind: o.kind, chainId: int(o.chainId), status: o.status, approvalTxHash: hashOrNull(o.approvalTxHash), ...hasPermit ? { permitTxHash: hashOrNull(o.permitTxHash) ?? fail3() } : {}, txHash: hashOrNull(o.txHash), amountIn: decOrNull(o.amountIn), amountOut: decOrNull(o.amountOut), ...hasLegs ? { legTxHashes: o.legTxHashes } : {} };
  });
  let attestation = null;
  if (s.attestation !== null) {
    const a = obj(s.attestation, ["message", "attestation", "eventNonce"]);
    if (typeof a.message !== "string" || !HEX.test(a.message) || typeof a.attestation !== "string" || !HEX.test(a.attestation) || typeof a.eventNonce !== "string") return fail3();
    attestation = { message: a.message, attestation: a.attestation, eventNonce: a.eventNonce };
  }
  let across = null;
  if (!legacy && s.across !== null) {
    const x = obj(s.across, ["asset", "depositId", "relayHash", "quoteTimestamp", "fillDeadline", "inputAmount", "outputAmount"]);
    const record = { asset: x.asset, depositId: dec(x.depositId), relayHash: typeof x.relayHash === "string" && /^0x[0-9a-f]{64}$/.test(x.relayHash) ? x.relayHash : fail3(), quoteTimestamp: int(x.quoteTimestamp), fillDeadline: int(x.fillDeadline), inputAmount: dec(x.inputAmount), outputAmount: dec(x.outputAmount) };
    if (!isAcrossRecord(record)) return fail3();
    across = record;
  }
  if (across === null && steps.some((st) => (st.kind === "across-deposit" || st.kind === "across-fill") && st.status === "confirmed")) return fail3();
  return {
    schema: CROSSCHAIN_STATE_SCHEMA,
    request: { fromChainId: int(r.fromChainId), toChainId: int(r.toChainId), tokenIn: addr(r.tokenIn), tokenOut: addr(r.tokenOut), amountIn: dec(r.amountIn), account: addr(r.account), recipient: addr(r.recipient), slippageBps: int(r.slippageBps), ...hasNative ? { nativeIn: true } : {} },
    speed: s.speed,
    candidateId: s.candidateId,
    createdAt: int(s.createdAt),
    steps,
    attestation,
    across
  };
}

// ../engine/token-info.ts
var ADDRESS3 = /^0x[0-9a-fA-F]{40}$/;
var word11 = (hex2, i) => BigInt("0x" + (hex2.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));
function decodeSymbol(hex2) {
  if (!/^0x[0-9a-fA-F]*$/.test(hex2) || hex2.length < 66) return null;
  let bytes2 = [];
  if (hex2.length >= 2 + 64 * 3 && word11(hex2, 0) === 32n) {
    const len = Number(word11(hex2, 1));
    if (len < 1 || len > 32 || hex2.length < 2 + 128 + len * 2) return null;
    for (let i = 0; i < len; i++) bytes2.push(parseInt(hex2.slice(130 + i * 2, 132 + i * 2), 16));
  } else {
    for (let i = 0; i < 32; i++) bytes2.push(parseInt(hex2.slice(2 + i * 2, 4 + i * 2), 16));
    const end = bytes2.indexOf(0);
    bytes2 = end < 0 ? bytes2 : bytes2.slice(0, end);
  }
  const text = String.fromCharCode(...bytes2);
  return /^[A-Za-z0-9.+_-]{1,12}$/.test(text) ? text : null;
}
async function readPastedToken(chainId, rpcs, address12, readers) {
  if (!ADDRESS3.test(address12) || /^0x0{40}$/i.test(address12)) throw new Error("TOKEN_ADDRESS_INVALID");
  if (await readers.chainId(rpcs) !== chainId) throw new Error("TOKEN_CHAIN_MISMATCH");
  const block = await readers.head(rpcs);
  const to = address12.toLowerCase();
  let decimals;
  try {
    const raw = await readers.call(rpcs, to, "0x313ce567", block);
    if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new Error("bad");
    const d = word11(raw, 0);
    if (d > 36n) throw new Error("bad");
    decimals = Number(d);
  } catch {
    throw new Error("TOKEN_NOT_ERC20");
  }
  let symbol = null;
  try {
    symbol = decodeSymbol(await readers.call(rpcs, to, "0x95d89b41", block));
  } catch {
    symbol = null;
  }
  return { chainId, address: to, decimals, symbol };
}

// ../engine/crosschain-runner.ts
function liveReceiptReader(fetchImpl = fetch) {
  return async (rpcs, txHash) => {
    if (rpcs.length < 2 || !/^0x[0-9a-f]{64}$/i.test(txHash)) throw new Error("CROSSCHAIN_RECEIPT_UNAVAILABLE");
    const all = await agreedAnswers(rpcs, async (e, spareLeft) => rpc(e, "eth_getTransactionReceipt", [txHash], fetchImpl, spareLeft ? 0 : 2), () => "");
    if (all.some((r) => r === null || r === void 0)) return null;
    const rs = all;
    if (rs.some((r) => r.status !== rs[0].status || (r.blockHash ?? "").toLowerCase() !== (rs[0].blockHash ?? "").toLowerCase() || typeof r.blockHash !== "string" || !Array.isArray(r.logs))) throw new Error("CROSSCHAIN_RECEIPT_DIVERGENCE");
    return { status: rs[0].status === "0x1", blockHash: rs[0].blockHash.toLowerCase(), logs: rs[0].logs };
  };
}
var TRANSFER_TOPIC2 = id("Transfer(address,address,uint256)");
var DEPOSIT_TOPIC = id("Deposit(address,uint256)");
var WRAP_DATA = "0xd0e30db0";
var padAddr = (a) => "0x" + "0".repeat(24) + a.toLowerCase().slice(2);
var lc3 = (s) => s.toLowerCase();
var fail2 = (code, extra = {}) => {
  throw Object.assign(new Error(code), extra);
};
function wrapProven(logs, wrappedToken, account, amount) {
  return logs.some((l) => lc3(l.address) === lc3(wrappedToken) && /^0x[0-9a-f]{64}$/i.test(l.data) && BigInt(l.data) === amount && (l.topics.length === 2 && lc3(l.topics[0]) === DEPOSIT_TOPIC && lc3(l.topics[1]) === padAddr(account) || l.topics.length === 3 && lc3(l.topics[0]) === TRANSFER_TOPIC2 && BigInt(l.topics[1]) === 0n && lc3(l.topics[2]) === padAddr(account)));
}
function receivedFromLogs(logs, token2, holder) {
  let total = 0n;
  for (const l of logs) {
    if (lc3(l.address) !== lc3(token2) || l.topics.length !== 3 || lc3(l.topics[0]) !== TRANSFER_TOPIC2 || lc3(l.topics[2]) !== padAddr(holder)) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(l.data)) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
    total += BigInt(l.data);
  }
  return total;
}
var PERMIT2_ADDRESS = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
var defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runCrosschain(input) {
  const { plan, candidate: candidate2, wallet, readers, v2Markets, v3Venues } = input;
  const solidlyVenues = input.solidlyVenues ?? [];
  const woofiVenues = input.woofiVenues ?? [];
  const dodoVenues = input.dodoVenues ?? [];
  const psmVenues = input.psmVenues ?? [];
  const v4Venues = input.v4Venues ?? [];
  const lbVenues = input.lbVenues ?? [];
  const blackholeVenues = input.blackholeVenues ?? [];
  const clammVenues = input.clammVenues ?? [];
  const curveVenues = input.curveVenues ?? [];
  const sleep = input.sleep ?? defaultSleep;
  const pollMs = input.receiptPollMs ?? 3e3, timeoutMs = input.receiptTimeoutMs ?? 10 * 6e4;
  const req = plan.request;
  let state = input.state ?? newCrosschainState(plan, candidate2, Math.floor(Date.now() / 1e3));
  if (state.candidateId !== candidate2.id || state.steps.length !== candidate2.steps.length || state.steps.some((s, i) => s.kind !== candidate2.steps[i].kind || s.chainId !== candidate2.steps[i].chainId) || state.request.account !== req.account || state.request.recipient !== req.recipient || state.request.amountIn !== req.amountIn.toString() || state.request.tokenIn !== req.tokenIn || state.request.tokenOut !== req.tokenOut || state.request.nativeIn === true !== (req.nativeIn === true) || req.nativeIn === true !== (state.steps[0]?.kind === "wrap") || state.steps.some((s, i) => s.kind === "wrap" && (i !== 0 || s.chainId !== req.fromChainId))) fail2("CROSSCHAIN_STATE_INVALID");
  const save = async (next) => {
    state = next;
    await input.onState(state);
  };
  if (!input.state) await save(state);
  const now = async () => {
    const n2 = input.nowSeconds;
    return typeof n2 === "function" ? n2() : n2 ?? Math.floor(Date.now() / 1e3);
  };
  const getFees = async () => {
    const f = typeof input.fees === "function" ? await input.fees() : input.fees;
    return f ?? fail2("CROSSCHAIN_FEE_UNAVAILABLE");
  };
  const acr = candidate2.kind === "across" ? candidate2.stages.across ?? null : null;
  const aSrc = ACROSS_CHAINS[req.fromChainId], aDst = ACROSS_CHAINS[req.toChainId];
  const src = CCTP_V2_CHAINS[req.fromChainId], dst = CCTP_V2_CHAINS[req.toChainId];
  const rpcsFor = (chainId) => CCTP_V2_CHAINS[chainId]?.rpcs ?? ACROSS_CHAINS[chainId]?.rpcs ?? v2Markets.find((m) => m.chainId === chainId)?.rpcs ?? v3Venues.find((v) => v.chainId === chainId)?.rpcs ?? solidlyVenues.find((v) => v.chainId === chainId)?.rpcs ?? woofiVenues.find((v) => v.chainId === chainId)?.rpcs ?? dodoVenues.find((v) => v.chainId === chainId)?.rpcs ?? v4Venues.find((v) => v.chainId === chainId)?.rpcs ?? lbVenues.find((v) => v.chainId === chainId)?.rpcs ?? blackholeVenues.find((v) => v.chainId === chainId)?.rpcs ?? clammVenues.find((v) => v.chainId === chainId)?.rpcs ?? curveVenues.find((v) => v.chainId === chainId)?.rpcs ?? [];
  const slippageBps = req.slippageBps;
  let burnPlanInMemory = null;
  const waitReceipt = async (chainId, hash, index, kind) => {
    input.onStatus?.("wait", { index, kind, chainId });
    const attempts = Math.max(1, Math.ceil(timeoutMs / pollMs));
    for (let i = 0; i < attempts; i++) {
      const r = await readers.receipt(rpcsFor(chainId), hash);
      if (r) {
        if (!r.status) fail2("CROSSCHAIN_RECEIPT_FAILED", { txHash: hash });
        return r;
      }
      await sleep(pollMs);
    }
    return fail2("CROSSCHAIN_RECEIPT_TIMEOUT", { txHash: hash });
  };
  const checkAccount = async () => {
    if (lc3(await wallet.account()) !== lc3(req.account)) fail2("CROSSCHAIN_ACCOUNT_CHANGED");
  };
  const ensureChain = async (chainId, index, kind) => {
    if (await wallet.chainId() === chainId) return;
    if (!wallet.switchChain) fail2("WALLET_NETWORK_CHANGED", { wantedChainId: chainId });
    input.onStatus?.("switch", { index, kind, chainId });
    await wallet.switchChain(chainId);
    if (await wallet.chainId() !== chainId) fail2("WALLET_NETWORK_CHANGED", { wantedChainId: chainId });
  };
  const allowanceCovers = async (chainId, token2, spender, amount) => {
    const rpcs = [...rpcsFor(chainId)];
    const head = await readers.head(rpcs);
    const raw = await readers.call(rpcs, token2, "0xdd62ed3e" + padAddr(req.account).slice(2) + padAddr(spender).slice(2), head);
    if (!/^0x[0-9a-f]{64}$/i.test(raw)) fail2("CROSSCHAIN_ALLOWANCE_UNREADABLE");
    return BigInt(raw) >= amount;
  };
  const permitCovers = async (chainId, token2, spender, amount, expiration) => {
    const rpcs = [...rpcsFor(chainId)];
    const head = await readers.head(rpcs);
    const a = decodeV4PermitAllowance(await readers.call(rpcs, PERMIT2_ADDRESS, v4PermitAllowanceCall(req.account, token2, spender), head));
    return a.amount >= amount && a.expiration >= expiration;
  };
  const firstIndex = (kind) => state.steps.findIndex((s) => s.kind === kind);
  for (let i = 0; i < state.steps.length; i++) {
    let step = state.steps[i];
    if (step.status === "confirmed") continue;
    await checkAccount();
    const ctx = { index: i, kind: step.kind, chainId: step.chainId };
    if (step.kind === "attestation") {
      if (!state.attestation) {
        input.onStatus?.("attest", ctx);
        const burnIdx = firstIndex("burn"), burn = state.steps[burnIdx];
        if (!src || !burn?.txHash) return fail2("CROSSCHAIN_STATE_INVALID");
        const got = await waitForCctpAttestation({ from: src, txHash: burn.txHash, fetchImpl: input.attestation?.fetchImpl, pollMs: input.attestation?.pollMs, timeoutMs: input.attestation?.timeoutMs });
        const burnPlan = burnPlanFor(burn.amountIn, got.message);
        verifyCctpMessage(got.message, burnPlan);
        await save(advanceCrosschainState(state, i, { attestation: { message: got.message, attestation: got.attestation, eventNonce: got.eventNonce } }));
      }
      await save(advanceCrosschainState(state, i, { status: "confirmed", amountOut: BigInt(state.steps[firstIndex("burn")].amountIn ?? "0") }));
      continue;
    }
    if (step.kind === "across-fill") {
      const rec = state.across;
      if (!rec || !aSrc || !aDst) return fail2("CROSSCHAIN_STATE_INVALID");
      if (acrossRelayHash(acrossRelayDataFromRecord(rec, aSrc, aDst, req.account, acrossRecipientFor(req, rec.asset)), aDst.chainId) !== rec.relayHash) return fail2("CROSSCHAIN_STATE_INVALID");
      input.onStatus?.("fill", ctx);
      const wait = input.across?.pollMs ?? 5e3, attempts = Math.max(1, Math.ceil((input.across?.timeoutMs ?? 20 * 6e4) / wait));
      let filled = false;
      for (let n2 = 0; n2 < attempts && !filled; n2++) {
        const status = await readAcrossFill(aDst, rec, readers);
        if (status.status === "filled") filled = true;
        else if (status.expired) {
          return fail2("CROSSCHAIN_ACROSS_EXPIRED", { refund: { chainId: aSrc.chainId, asset: rec.asset, amount: rec.inputAmount, depositTxHash: state.steps[firstIndex("across-deposit")].txHash, depositId: rec.depositId, fillDeadline: rec.fillDeadline } });
        } else await sleep(wait);
      }
      if (!filled) return fail2("CROSSCHAIN_ACROSS_FILL_TIMEOUT", { fillDeadline: rec.fillDeadline });
      await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn: BigInt(rec.inputAmount), amountOut: BigInt(rec.outputAmount) }));
      continue;
    }
    if (step.kind === "swap" && candidate2.sourceRoute?.kind === "xsplit") {
      await runSplit(i, candidate2.sourceRoute);
      continue;
    }
    let hash = step.status === "submitted" ? step.txHash : null;
    if (!hash) {
      if (step.approvalTxHash) await waitReceipt(step.chainId, step.approvalTxHash, i, step.kind);
      if (step.permitTxHash) await waitReceipt(step.chainId, step.permitTxHash, i, step.kind);
      const built = await buildFor(i);
      const calls = built.calls;
      let burnAmount;
      if (step.kind === "burn") burnAmount = BigInt(built.plan === void 0 ? 0 : built.plan.amount);
      if (step.kind === "across-deposit") burnAmount = built.plan.amount;
      if (calls.length === 0) fail2("CROSSCHAIN_STATE_INVALID");
      if (built.permit && (step.kind === "wrap" || built.permit.value !== 0n || lc3(built.permit.to) !== lc3(PERMIT2_ADDRESS) || built.permit.amount <= 0n)) fail2("CROSSCHAIN_STATE_INVALID");
      if (step.kind === "wrap" ? calls.length !== 1 || built.approval !== void 0 || calls[0].value !== req.amountIn : calls.some((c) => c.value !== 0n) || built.approval !== void 0 && built.approval.value !== 0n) fail2("CROSSCHAIN_STATE_INVALID");
      await ensureChain(step.chainId, i, step.kind);
      const needsApproval = built.approval ? !await allowanceCovers(step.chainId, built.approval.token, built.approval.spender, built.approval.amount) : false;
      const needsPermit = built.permit ? !await permitCovers(step.chainId, built.permit.token, built.permit.spender, built.permit.amount, built.permit.expiration) : false;
      const strip = (c) => ({ to: c.to, data: c.data, value: c.value });
      await save(state);
      if ((needsApproval || needsPermit) && wallet.sendBatch) {
        input.onStatus?.("approve", ctx);
        const sent = await wallet.sendBatch(step.chainId, [...needsApproval ? [strip(built.approval)] : [], ...needsPermit ? [strip(built.permit)] : [], ...calls.map(strip)]);
        hash = typeof sent === "string" ? sent : sent[sent.length - 1];
      } else {
        if (needsApproval) {
          input.onStatus?.("approve", ctx);
          const approvalHash = await wallet.send(step.chainId, strip(built.approval));
          await save(advanceCrosschainState(state, i, { approvalTxHash: approvalHash }));
          await waitReceipt(step.chainId, approvalHash, i, step.kind);
          await save(state);
        }
        if (needsPermit) {
          input.onStatus?.("approve", ctx);
          const permitHash = await wallet.send(step.chainId, strip(built.permit));
          await save(advanceCrosschainState(state, i, { permitTxHash: permitHash }));
          await waitReceipt(step.chainId, permitHash, i, step.kind);
          await save(state);
        }
        input.onStatus?.("send", ctx);
        hash = await wallet.send(step.chainId, strip(calls[0]));
      }
      await save(advanceCrosschainState(state, i, { status: "submitted", txHash: hash, ...burnAmount !== void 0 ? { amountIn: burnAmount } : {} }));
      step = state.steps[i];
    }
    const receipt = await waitReceipt(step.chainId, hash, i, step.kind);
    const { amountIn, amountOut, across } = measure(i, receipt);
    await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn, amountOut, ...across ? { across } : {} }));
  }
  input.onStatus?.("done", { index: state.steps.length, kind: "done", chainId: req.toChainId });
  return state;
  async function runSplit(i, route) {
    const step = state.steps[i], n2 = route.planner.legs.length;
    const strip = (c) => ({ to: c.to, data: c.data, value: c.value });
    let hashes = [...step.legTxHashes ?? []];
    if (step.approvalTxHash) await waitReceipt(step.chainId, step.approvalTxHash, i, step.kind);
    if (step.permitTxHash) await waitReceipt(step.chainId, step.permitTxHash, i, step.kind);
    if (hashes.length > n2) fail2("CROSSCHAIN_STATE_INVALID");
    for (const h of new Set(hashes)) await waitReceipt(step.chainId, h, i, step.kind);
    if (hashes.length < n2) {
      const built = await buildFor(i);
      const calls = built.calls, approvals = built.approvals ?? [], permits = built.permits ?? [];
      if (calls.length !== n2 - hashes.length || calls.some((c) => c.value !== 0n) || approvals.some((a) => a.value !== 0n) || permits.some((p) => p.value !== 0n || lc3(p.to) !== lc3(PERMIT2_ADDRESS) || p.amount <= 0n)) fail2("CROSSCHAIN_STATE_INVALID");
      await ensureChain(step.chainId, i, step.kind);
      const needApprovals = [], needPermits = [];
      for (const a of approvals) if (!await allowanceCovers(step.chainId, a.token, a.spender, a.amount)) needApprovals.push(a);
      for (const p of permits) if (!await permitCovers(step.chainId, p.token, p.spender, p.amount, p.expiration)) needPermits.push(p);
      await save(state);
      if (hashes.length === 0 && wallet.sendBatch) {
        input.onStatus?.("approve", { index: i, kind: step.kind, chainId: step.chainId });
        const sent = await wallet.sendBatch(step.chainId, [...needApprovals.map(strip), ...needPermits.map(strip), ...calls.map(strip)]);
        const list = typeof sent === "string" ? calls.map(() => sent) : sent;
        if (list.length !== calls.length) fail2("CROSSCHAIN_BATCH_RESULT_INVALID");
        hashes = list.map((h) => h.toLowerCase());
        await save(advanceCrosschainState(state, i, { status: "submitted", txHash: hashes[hashes.length - 1], legTxHashes: hashes }));
      } else {
        for (const a of needApprovals) {
          input.onStatus?.("approve", { index: i, kind: step.kind, chainId: step.chainId });
          const h = await wallet.send(step.chainId, strip(a));
          await save(advanceCrosschainState(state, i, { approvalTxHash: h }));
          await waitReceipt(step.chainId, h, i, step.kind);
        }
        for (const p of needPermits) {
          input.onStatus?.("approve", { index: i, kind: step.kind, chainId: step.chainId });
          const h = await wallet.send(step.chainId, strip(p));
          await save(advanceCrosschainState(state, i, { permitTxHash: h }));
          await waitReceipt(step.chainId, h, i, step.kind);
        }
        const first = hashes.length;
        for (let k = 0; k < calls.length; k++) {
          const done = hashes.length;
          try {
            input.onStatus?.("send", { index: i, kind: step.kind, chainId: step.chainId });
            const h = (await wallet.send(step.chainId, strip(calls[k]))).toLowerCase();
            hashes = [...hashes, h];
            await save(advanceCrosschainState(state, i, { status: "submitted", txHash: h, legTxHashes: hashes }));
            await waitReceipt(step.chainId, h, i, step.kind);
          } catch (cause) {
            if (done > 0 || k > 0 || first > 0) throw Object.assign(new Error("CROSSCHAIN_PARTIAL_FILL"), { cause, sentLegs: hashes.length, totalLegs: n2, legTxHashes: hashes });
            throw cause;
          }
        }
      }
    }
    let out = 0n;
    for (const h of new Set(hashes)) {
      const r = await waitReceipt(step.chainId, h, i, step.kind);
      out += receivedFromLogs(r.logs, req.tokenOut, req.recipient);
    }
    if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
    await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn: req.amountIn, amountOut: out }));
  }
  async function buildFor(i) {
    const step = state.steps[i];
    const nowSeconds = await now();
    const common = { slippageBps, nowSeconds, readers, v2Markets, v3Venues, solidlyVenues, woofiVenues, dodoVenues, psmVenues, v4Venues, lbVenues, blackholeVenues, clammVenues, curveVenues, sender: req.account };
    switch (step.kind) {
      case "wrap": {
        const w = CROSSCHAIN_WRAPPED_NATIVE[step.chainId];
        if (!w || req.nativeIn !== true || step.chainId !== req.fromChainId || lc3(w) !== lc3(req.tokenIn)) return fail2("CROSSCHAIN_STATE_INVALID");
        return { chainId: step.chainId, calls: [{ to: getAddress(w), data: WRAP_DATA, value: req.amountIn }], expectedOut: req.amountIn, minOut: req.amountIn, plan: void 0 };
      }
      case "psm-swap": {
        const first = candidate2.firstRoute;
        if (!first || state.steps[i + 1]?.kind !== "swap" || lc3(first.tokenIn) !== lc3(req.tokenIn)) return fail2("CROSSCHAIN_STATE_INVALID");
        return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, tokenOut: first.tokenOut, amountIn: req.amountIn, recipient: req.account, route: first });
      }
      case "hop-swap": {
        const k = hopIndex(i);
        if (k < 0) return fail2("CROSSCHAIN_STATE_INVALID");
        const route = candidate2.hopRoutes[k];
        const amountIn = k === 0 ? req.amountIn : BigInt(state.steps[i - 1].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID"));
        return holdsHop(await buildSwapStep({ ...common, chainId: step.chainId, tokenIn: route.tokenIn, tokenOut: route.tokenOut, amountIn, recipient: req.account, route }), route, amountIn);
      }
      case "swap": {
        if (candidate2.hopRoutes) {
          const k = hopIndex(i), route = candidate2.hopRoutes[k];
          if (k < 1 || !route || k !== candidate2.hopRoutes.length - 1) return fail2("CROSSCHAIN_STATE_INVALID");
          const amountIn = BigInt(state.steps[i - 1].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID"));
          return holdsHop(await buildSwapStep({ ...common, chainId: step.chainId, tokenIn: route.tokenIn, tokenOut: req.tokenOut, amountIn, recipient: req.recipient, route }), route, amountIn);
        }
        const p = firstIndex("psm-swap"), first = candidate2.firstRoute;
        if (p >= 0) {
          if (!first || p !== i - 1) return fail2("CROSSCHAIN_STATE_INVALID");
          return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: first.tokenOut, tokenOut: req.tokenOut, amountIn: BigInt(state.steps[p].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")), recipient: req.recipient, route: candidate2.sourceRoute ?? void 0 });
        }
        return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, tokenOut: req.tokenOut, amountIn: req.amountIn, recipient: req.recipient, route: candidate2.sourceRoute ?? void 0, legsFrom: step.legTxHashes?.length ?? 0 });
      }
      case "source-swap":
        return buildSourceSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, amountIn: req.amountIn, account: req.account, route: candidate2.sourceRoute ?? void 0, ...acr ? { bridgeToken: acr.sourceToken } : {} });
      case "burn": {
        if (!src || !dst || !state.speed) return fail2("CROSSCHAIN_STATE_INVALID");
        const s = firstIndex("source-swap");
        const amount = step.amountIn !== null ? BigInt(step.amountIn) : s >= 0 ? BigInt(state.steps[s].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")) : req.amountIn;
        const built = await buildBurnStep({ from: src, to: dst, amount, account: req.account, mintRecipient: mintRecipientFor(req), speed: state.speed, fees: await getFees(), nowSeconds, readers });
        burnPlanInMemory = built.plan;
        return built;
      }
      case "across-deposit": {
        if (!acr || !aSrc || !aDst) return fail2("CROSSCHAIN_STATE_INVALID");
        const s = firstIndex("source-swap");
        const amount = step.amountIn !== null ? BigInt(step.amountIn) : s >= 0 ? BigInt(state.steps[s].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")) : req.amountIn;
        const quote = await (input.across?.quote ?? liveAcrossQuoteReader())({ from: aSrc, to: aDst, asset: acr.asset, amount });
        if (quote.outputAmount < acr.minOutput) return fail2("CROSSCHAIN_ACROSS_BELOW_MIN");
        return buildAcrossDepositStep({ from: aSrc, to: aDst, asset: acr.asset, amount, account: req.account, recipient: acrossRecipientFor(req, acr.asset), quote, readers });
      }
      case "mint": {
        if (!dst || !state.attestation) return fail2("CROSSCHAIN_STATE_INVALID");
        const burn = state.steps[firstIndex("burn")];
        return buildMintStep({ to: dst, burnPlan: burnPlanFor(burn.amountIn, state.attestation.message), attested: state.attestation, readers });
      }
      case "destination-swap": {
        const m = state.steps[bridgedInIndex()];
        return buildDestinationSwapStep({ ...common, chainId: step.chainId, tokenOut: req.tokenOut, mintedAmount: BigInt(m.amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")), recipient: req.recipient, route: candidate2.destinationRoute ?? void 0, ...acr ? { bridgeToken: acr.destinationToken } : {} });
      }
      default:
        return fail2("CROSSCHAIN_STATE_INVALID");
    }
  }
  function hopIndex(i) {
    const hops = candidate2.hopRoutes;
    if (!hops) return -1;
    const k = state.steps.slice(0, i).filter((s) => s.kind === "hop-swap").length;
    return k < hops.length && state.steps.filter((s) => s.kind === "hop-swap").length === hops.length - 1 ? k : -1;
  }
  function holdsHop(built, route, actualIn) {
    if (!hopStillHolds(route.amountIn, route.amountOut, actualIn, built.expectedOut, slippageBps)) fail2("CROSSCHAIN_ROUTE_CHANGED");
    return built;
  }
  function burnPlanFor(burnAmountIn, message) {
    if (burnPlanInMemory) return burnPlanInMemory;
    if (!src || !dst || !state.speed || burnAmountIn === null) return fail2("CROSSCHAIN_STATE_INVALID");
    const amount = BigInt(burnAmountIn);
    const maxFee = BigInt("0x" + message.slice(2 + (148 + 132) * 2, 2 + (148 + 164) * 2));
    if (maxFee * 100n > amount) fail2("CROSSCHAIN_STATE_INVALID");
    return {
      network: src.network,
      sourceChainId: src.chainId,
      destinationChainId: dst.chainId,
      sourceDomain: src.domain,
      destinationDomain: dst.domain,
      speed: state.speed,
      minFinalityThreshold: state.speed === "fast" ? 1e3 : 2e3,
      burner: getAddress(req.account),
      recipient: getAddress(mintRecipientFor(req)),
      amount,
      maxFee,
      feeDisplay: "",
      minReceived: amount - maxFee,
      // Verification-only: nothing is ever sent from a rebuilt plan.
      approval: { to: src.usdc, spender: src.tokenMessenger, amount, data: "0x", value: 0n },
      burn: { to: src.tokenMessenger, data: "0x", value: 0n },
      verifiedAt: { source: 0, destination: 0 },
      createdAt: 0
    };
  }
  function bridgedInIndex() {
    const m = firstIndex("mint");
    return m >= 0 ? m : firstIndex("across-fill");
  }
  function measure(i, receipt) {
    const step = state.steps[i];
    switch (step.kind) {
      case "wrap": {
        const wrappedToken = CROSSCHAIN_WRAPPED_NATIVE[step.chainId];
        if (!wrappedToken) return fail2("CROSSCHAIN_STATE_INVALID");
        if (!wrapProven(receipt.logs, wrappedToken, req.account, req.amountIn)) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: req.amountIn, amountOut: req.amountIn };
      }
      case "psm-swap": {
        const first = candidate2.firstRoute;
        if (!first) return fail2("CROSSCHAIN_STATE_INVALID");
        const out = receivedFromLogs(receipt.logs, first.tokenOut, req.account);
        if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: req.amountIn, amountOut: out };
      }
      case "hop-swap": {
        const k = hopIndex(i);
        if (k < 0) return fail2("CROSSCHAIN_STATE_INVALID");
        const route = candidate2.hopRoutes[k], out = receivedFromLogs(receipt.logs, route.tokenOut, req.account);
        if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: k === 0 ? req.amountIn : BigInt(state.steps[i - 1].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")), amountOut: out };
      }
      case "swap": {
        if (candidate2.hopRoutes) {
          const out2 = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient);
          if (out2 <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
          return { amountIn: BigInt(state.steps[i - 1].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")), amountOut: out2 };
        }
        const p = firstIndex("psm-swap");
        const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient);
        if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: p >= 0 ? BigInt(state.steps[p].amountOut ?? fail2("CROSSCHAIN_STATE_INVALID")) : req.amountIn, amountOut: out };
      }
      case "source-swap": {
        const out = receivedFromLogs(receipt.logs, acr ? acr.sourceToken : src.usdc, req.account);
        if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: req.amountIn, amountOut: out };
      }
      case "burn": {
        const a = BigInt(step.amountIn ?? fail2("CROSSCHAIN_STATE_INVALID"));
        return { amountIn: a, amountOut: a };
      }
      case "across-deposit": {
        if (!acr || !aSrc || !aDst) return fail2("CROSSCHAIN_STATE_INVALID");
        const amount = BigInt(step.amountIn ?? fail2("CROSSCHAIN_STATE_INVALID"));
        const record = parseAcrossDeposit(receipt.logs, { from: aSrc, to: aDst, asset: acr.asset, amount, account: req.account, recipient: acrossRecipientFor(req, acr.asset), minOutput: acr.minOutput });
        return { amountIn: amount, amountOut: BigInt(record.outputAmount), across: record };
      }
      case "mint": {
        const out = usdcMintedFromLogs(receipt.logs, dst.usdc, mintRecipientFor(req));
        if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: BigInt(state.steps[firstIndex("burn")].amountIn ?? "0"), amountOut: out };
      }
      default: {
        const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient);
        if (out <= 0n) fail2("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: BigInt(state.steps[bridgedInIndex()].amountOut ?? "0"), amountOut: out };
      }
    }
  }
}

// ../engine/solidly-venues.example.json
var solidly_venues_example_default = {
  schema: "realdex.solidly-venues.v1",
  venues: [
    {
      id: "base-aerodrome",
      label: "Aerodrome \xB7 Base",
      kind: "solidly",
      chainId: 8453,
      rpcs: [
        "https://base-rpc.publicnode.com",
        "https://mainnet.base.org"
      ],
      factory: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da",
      router: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43",
      slipstream: {
        factory: "0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A",
        quoter: "0x254cF9E1E6e233aA1AC962CB9B05b2cfeAaE15b0",
        swapRouter: "0xBE6D8f0d05cC4be24d5167a3eF062215bE6D18a5"
      },
      slipstreamMore: [
        {
          factory: "0xaDe65c38CD4849aDBA595a4323a8C7DdfE89716a",
          quoter: "0x3d4C22254F86f64B7eC90ab8F7aeC1FBFD271c6C",
          swapRouter: "0xcbBb8035cAc7D4B3Ca7aBb74cF7BdF900215Ce0D"
        },
        {
          factory: "0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef",
          quoter: "0x514c8B5f54112481E28028F1166Bd78501089259",
          swapRouter: "0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F"
        },
        {
          factory: "0x9CB220581b91b0C83223012FE69688b92aD07a76",
          quoter: "0x1dDfeC5058180C207F55BB77D95AcDd0d8227868",
          swapRouter: "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418",
          quoterKind: "metaquoter"
        }
      ]
    },
    {
      id: "op-velodrome",
      label: "Velodrome V2 \xB7 Optimism",
      kind: "solidly",
      chainId: 10,
      rpcs: [
        "https://optimism-rpc.publicnode.com",
        "https://mainnet.optimism.io",
        "https://1rpc.io/op"
      ],
      factory: "0xF1046053aa5682b4F9a81b5481394DA16BE5FF5a",
      router: "0xa062aE8A9c5e11aaA026fc2670B0D65cCc8B2858",
      slipstream: {
        factory: "0xCc0bDDB707055e04e497aB22a59c2aF4391cd12F",
        quoter: "0x89D8218ed5fF1e46d8dcd33fb0bbeE3be1621466",
        swapRouter: "0x0792a633F0c19c351081CF4B211F68F79bCc9676"
      },
      slipstreamMore: [
        {
          factory: "0xe13Dd1fbA721Aa81a1826D9523AC9BC7d260c879",
          quoter: "0xAd432b2ca49965266133F2bd4c17dc1Ec12f5DEB",
          swapRouter: "0xbA3aEe516399388C779463183d00bB579f5041Ca"
        },
        {
          factory: "0xfeaB42D90055db3a0616249f76B6002D72266778",
          quoter: "0x1dDfeC5058180C207F55BB77D95AcDd0d8227868",
          swapRouter: "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418",
          quoterKind: "metaquoter"
        }
      ]
    }
  ]
};

// ../engine/woofi-venues.example.json
var woofi_venues_example_default = {
  schema: "realdex.woofi-venues.v1",
  venues: [
    {
      id: "op-woofi",
      label: "WOOFi \xB7 Optimism",
      kind: "woofi",
      chainId: 10,
      rpcs: ["https://optimism-rpc.publicnode.com", "https://mainnet.optimism.io", "https://1rpc.io/op"],
      pool: "0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4",
      router: "0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7",
      wooracle: "0xf9b0c8Ee13AE2fC0665764ecbdB417685dEa8081"
    },
    {
      id: "arb-woofi",
      label: "WOOFi \xB7 Arbitrum",
      kind: "woofi",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      pool: "0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4",
      router: "0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7",
      wooracle: "0xf9b0c8Ee13AE2fC0665764ecbdB417685dEa8081"
    },
    {
      id: "base-woofi",
      label: "WOOFi \xB7 Base",
      kind: "woofi",
      chainId: 8453,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      pool: "0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4",
      router: "0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7",
      wooracle: "0xf9b0c8Ee13AE2fC0665764ecbdB417685dEa8081"
    },
    {
      id: "avax-woofi",
      label: "WOOFi \xB7 Avalanche",
      kind: "woofi",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      pool: "0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4",
      router: "0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7",
      wooracle: "0xf9b0c8Ee13AE2fC0665764ecbdB417685dEa8081"
    },
    {
      id: "polygon-woofi",
      label: "WOOFi \xB7 Polygon PoS",
      kind: "woofi",
      chainId: 137,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      pool: "0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4",
      router: "0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7",
      wooracle: "0xf9b0c8Ee13AE2fC0665764ecbdB417685dEa8081"
    },
    {
      id: "linea-woofi",
      label: "WOOFi \xB7 Linea",
      kind: "woofi",
      chainId: 59144,
      rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://1rpc.io/linea"],
      pool: "0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4",
      router: "0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7",
      wooracle: "0x2A375567f5E13F6bd74fDa7627Df3b1Af6BfA5a6"
    }
  ]
};

// ../engine/dodo-venues.example.json
var dodo_venues_example_default = {
  schema: "realdex.dodo-venues.v1",
  venues: [
    {
      id: "base-dodo",
      label: "DODO V2 \xB7 Base",
      kind: "dodo",
      chainId: 8453,
      rpcs: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"],
      proxy: "0x4CAD0052524648A7Fa2cfE279997b00239295F33",
      approve: "0x89872650fA1A391f58B4E144222bB02e44db7e3B",
      approveProxy: "0x6de4d882a84A98f4CCD5D33ea6b3C99A07BAbeB1",
      factories: [
        "0x0226fCE8c969604C3A0AD19c37d1FAFac73e13c2",
        "0xc0F9553Df63De5a97Fe64422c8578D0657C360f7",
        "0x200D866Edf41070DE251Ef92715a6Ea825A5Eb80"
      ]
    },
    {
      id: "arb-dodo",
      label: "DODO V2 \xB7 Arbitrum",
      kind: "dodo",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      proxy: "0x88CBf433471A0CD8240D2a12354362988b4593E5",
      approve: "0xA867241cDC8d3b0C07C85cC06F25a0cD3b5474d8",
      approveProxy: "0x311E670c3305a0BD55184c1C6580eBeA1FA611F0",
      factories: [
        "0xDa4c4411c55B0785e501332354A036c04833B72b",
        "0xa6Cf3d163358aF376ec5e8B7Cc5e102a05FdE63D",
        "0xC8fE2440744dcd733246a4dB14093664DEFD5A53",
        "0xDdB13e6dd168E1a68DC2285Cb212078ae10394A9"
      ]
    },
    {
      id: "avax-dodo",
      label: "DODO V2 \xB7 Avalanche",
      kind: "dodo",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      proxy: "0x2cD18557E14aF72DAA8090BcAA95b231ffC9ea26",
      approve: "0xCFea63e3DE31De53D68780Dd65675F169439e470",
      approveProxy: "0x96a75d73b3de29c009863fA6329D96b2181D3Dc4",
      factories: [
        "0xfF133A6D335b50bDAa6612D19E1352B049A8aE6a",
        "0xb7865a5ceE051d35B09A48b624D7057d3362655a",
        "0x2b0d94Eb7A63B8a2909dE1CB3951ecF7Ae76D2fE"
      ]
    },
    {
      id: "linea-dodo",
      label: "DODO V2 \xB7 Linea",
      kind: "dodo",
      chainId: 59144,
      rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://1rpc.io/linea"],
      proxy: "0x4CAD0052524648A7Fa2cfE279997b00239295F33",
      approve: "0x6de4d882a84A98f4CCD5D33ea6b3C99A07BAbeB1",
      approveProxy: "0xCb3dC90E800C961d4a206BeAAFd92A6d2E06495e",
      factories: [
        "0xc0F9553Df63De5a97Fe64422c8578D0657C360f7",
        "0x97bBF5BB1dcfC93A8c67e97E50Bea19DB3416A83",
        "0x2933c0374089D7D98BA0C71c5E02E1A0e09deBEE"
      ]
    }
  ]
};

// ../engine/psm-venues.example.json
var psm_venues_example_default = {
  schema: "realdex.psm-venues.v1",
  venues: [
    {
      id: "eth-lite-psm",
      label: "Sky LitePSM \xB7 Ethereum",
      kind: "psm",
      chainId: 1,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      psm: "0xf6e72Db5454dd049d0788e411b06CfAF16853042",
      gem: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      dai: "0x6B175474E89094C44Da98b954EedeAC495271d0F",
      pocket: "0x37305B1cD40574E4C5Ce33f8e8306Be057fD7341",
      usds: {
        token: "0xdC035D45d973E3EC169d2276DDab16f1e407384F",
        wrapper: "0xA188EEC8F81263234dA3622A406892F3D630f98c"
      }
    }
  ]
};

// ../engine/v4-venues.example.json
var v4_venues_example_default = {
  schema: "realdex.v4-venues.v1",
  venues: [
    {
      id: "eth-univ4",
      label: "Uniswap V4 \xB7 Ethereum",
      kind: "uniswap-v4",
      chainId: 1,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      poolManager: "0x000000000004444c5dc75cB358380D2e3dE08A90",
      stateView: "0x7ffe42c4a5deea5b0fec41c94c136cf115597227",
      quoter: "0x99bd42B2B22e531f283b7F8a86dFf631EB16A9D1",
      universalRouter: "0x66a9893cc07d91d95644aedd05d03f95e1dba8af",
      permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
      tiers: [{ fee: 100, tickSpacing: 1 }, { fee: 500, tickSpacing: 10 }, { fee: 3e3, tickSpacing: 60 }, { fee: 1e4, tickSpacing: 200 }],
      stableTiers: [{ fee: 6, tickSpacing: 1 }, { fee: 7, tickSpacing: 1 }, { fee: 8, tickSpacing: 1 }, { fee: 10, tickSpacing: 1 }],
      stablecoins: ["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0xdac17f958d2ee523a2206206994597c13d831ec7", "0x6b175474e89094c44da98b954eedeac495271d0f"],
      hookAllowlist: []
    },
    {
      id: "base-univ4",
      label: "Uniswap V4 \xB7 Base",
      kind: "uniswap-v4",
      chainId: 8453,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      poolManager: "0x498581ff718922c3f8e6a244956af099b2652b2b",
      stateView: "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71",
      quoter: "0xE1A6C5803e3c44368b171BD680c7D32dfc92CA47",
      universalRouter: "0x6ff5693b99212da76ad316178a184ab56d299b43",
      permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
      tiers: [{ fee: 100, tickSpacing: 1 }, { fee: 500, tickSpacing: 10 }, { fee: 3e3, tickSpacing: 60 }, { fee: 1e4, tickSpacing: 200 }],
      stableTiers: [{ fee: 6, tickSpacing: 1 }, { fee: 7, tickSpacing: 1 }, { fee: 8, tickSpacing: 1 }, { fee: 10, tickSpacing: 1 }],
      stablecoins: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2", "0x50c5725949a6f0c72e6c4a641f24049a917db0cb"],
      hookAllowlist: []
    },
    {
      id: "arb-univ4",
      label: "Uniswap V4 \xB7 Arbitrum One",
      kind: "uniswap-v4",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      poolManager: "0x360e68faccca8ca495c1b759fd9eee466db9fb32",
      stateView: "0x76fd297e2d437cd7f76d50f01afe6160f86e9990",
      quoter: "0x8928074CA1b241D8Ec02815881c1Af11E8bC5219",
      universalRouter: "0xa51afafe0263b40edaef0df8781ea9aa03e381a3",
      permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
      tiers: [{ fee: 100, tickSpacing: 1 }, { fee: 500, tickSpacing: 10 }, { fee: 3e3, tickSpacing: 60 }, { fee: 1e4, tickSpacing: 200 }],
      stableTiers: [{ fee: 6, tickSpacing: 1 }, { fee: 7, tickSpacing: 1 }, { fee: 8, tickSpacing: 1 }, { fee: 10, tickSpacing: 1 }],
      stablecoins: ["0xaf88d065e77c8cc2239327c5edb3a432268e5831", "0xff970a61a04b1ca14834a43f5de4533ebddb5cc8", "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1"],
      hookAllowlist: []
    },
    {
      id: "op-univ4",
      label: "Uniswap V4 \xB7 Optimism",
      kind: "uniswap-v4",
      chainId: 10,
      rpcs: ["https://optimism-rpc.publicnode.com", "https://mainnet.optimism.io", "https://1rpc.io/op"],
      poolManager: "0x9a13f98cb987694c9f086b1f5eb990eea8264ec3",
      stateView: "0xc18a3169788f4f75a170290584eca6395c75ecdb",
      quoter: "0xd673F731EDFe5AaF1bDa7FD43D13Bbb5150B87Ca",
      universalRouter: "0x851116d9223fabed8e56c0e6b8ad0c31d98b3507",
      permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
      tiers: [{ fee: 100, tickSpacing: 1 }, { fee: 500, tickSpacing: 10 }, { fee: 3e3, tickSpacing: 60 }, { fee: 1e4, tickSpacing: 200 }],
      stableTiers: [{ fee: 6, tickSpacing: 1 }, { fee: 7, tickSpacing: 1 }, { fee: 8, tickSpacing: 1 }, { fee: 10, tickSpacing: 1 }],
      stablecoins: ["0x0b2c639c533813f4aa9d7837caf62653d097ff85", "0x7f5c764cbc14f9669b88837ca1490cca17c31607", "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58", "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1"],
      hookAllowlist: []
    },
    {
      id: "polygon-univ4",
      label: "Uniswap V4 \xB7 Polygon",
      kind: "uniswap-v4",
      chainId: 137,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      poolManager: "0x67366782805870060151383f4bbff9dab53e5cd6",
      stateView: "0x5ea1bd7974c8a611cbab0bdcafcb1d9cc9b3ba5a",
      quoter: "0x31AB0Dea31FC0ad5A54F03cD59C896eCD067447B",
      universalRouter: "0x1095692a6237d83c6a72f3f5efedb9a670c49223",
      permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
      tiers: [{ fee: 100, tickSpacing: 1 }, { fee: 500, tickSpacing: 10 }, { fee: 3e3, tickSpacing: 60 }, { fee: 1e4, tickSpacing: 200 }],
      stableTiers: [{ fee: 6, tickSpacing: 1 }, { fee: 7, tickSpacing: 1 }, { fee: 8, tickSpacing: 1 }, { fee: 10, tickSpacing: 1 }],
      stablecoins: ["0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", "0x2791bca1f2de4661ed88a30c99a7a9449aa84174", "0xc2132d05d31c914a87c6611c10748aeb04b58e8f", "0x8f3cf7ad23cd3cadbd9735aff958023239c6a063"],
      hookAllowlist: []
    },
    {
      id: "avax-univ4",
      label: "Uniswap V4 \xB7 Avalanche C-Chain",
      kind: "uniswap-v4",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      poolManager: "0x06380c0e0912312b5150364b9dc4542ba0dbbc85",
      stateView: "0xc3c9e198c735a4b97e3e683f391ccbdd60b69286",
      quoter: "0xf27e532878B622d6b916F524E8711880107D4eF0",
      universalRouter: "0x94b75331ae8d42c1b61065089b7d48fe14aa73b7",
      permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
      tiers: [{ fee: 100, tickSpacing: 1 }, { fee: 500, tickSpacing: 10 }, { fee: 2500, tickSpacing: 25 }, { fee: 3e3, tickSpacing: 60 }, { fee: 1e4, tickSpacing: 200 }],
      stableTiers: [],
      stablecoins: [],
      hookAllowlist: []
    }
  ]
};

// ../engine/lb-venues.example.json
var lb_venues_example_default = {
  schema: "realdex.lb-venues.v1",
  venues: [
    {
      id: "avax-lfj-lb",
      label: "LFJ Liquidity Book \xB7 Avalanche",
      kind: "lfj-lb",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      router: "0x18556DA13313f3532c54711497A8FedAC273220E",
      factory: "0xb43120c4745967fa9b93E79C149E66B0f2D6Fe0c",
      factoryV21: "0x8e42f2F4101563bF679975178e880FD87d3eFd4e"
    },
    {
      id: "arb-lfj-lb",
      label: "LFJ Liquidity Book \xB7 Arbitrum",
      kind: "lfj-lb",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      router: "0x18556DA13313f3532c54711497A8FedAC273220E",
      factory: "0xb43120c4745967fa9b93E79C149E66B0f2D6Fe0c",
      factoryV21: "0x8e42f2F4101563bF679975178e880FD87d3eFd4e"
    },
    {
      id: "avax-pharaoh-lb",
      label: "Pharaoh DLMM \xB7 Avalanche",
      kind: "lfj-lb",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      router: "0xff2BEFC4ff86CB0f3e8D3d9D6200B7A05BF5D93d",
      factory: null,
      factoryV21: "0xEb480050b016f6c6d45203D2346B68bDDDa23D4D"
    }
  ]
};

// ../engine/blackhole-venues.example.json
var blackhole_venues_example_default = {
  schema: "realdex.blackhole-venues.v1",
  venues: [
    {
      id: "avax-blackhole-v2",
      label: "Blackhole \xB7 Avalanche",
      kind: "blackhole-v2",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      router: "0x9EED160D7D8253DeC1A2A512e504DE5E7ff3C111",
      factory: "0xfE926062Fb99CA5653080d6C14fE945Ad68c265C",
      helper: "0xB603a73eb0E8713b87F957051D5128548bCA37d7"
    }
  ]
};

// ../engine/curve-venues.example.json
var curve_venues_example_default = {
  schema: "realdex.curve-venues.v1",
  venues: [
    {
      id: "eth-curve",
      label: "Curve \xB7 Ethereum",
      kind: "curve",
      chainId: 1,
      rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"],
      registries: ["0xF98B45FA17DE75FB1aD0e7aFD971b0ca00e379fC", "0x6A8cbed756804B16E05E741eDaBd5cB544AE21bf", "0x98EE851a00abeE0d95D08cF4CA2BdCE32aeaAF7F", "0x0c0e5f2fF0ff18a3be9b835635039256dC4B4963"]
    },
    {
      id: "op-curve",
      label: "Curve \xB7 Optimism",
      kind: "curve",
      chainId: 10,
      rpcs: ["https://optimism-rpc.publicnode.com", "https://mainnet.optimism.io", "https://1rpc.io/op"],
      registries: ["0x5eeE3091f747E60a045a2E715a4c71e600e31F6E", "0x98EE851a00abeE0d95D08cF4CA2BdCE32aeaAF7F", "0xc6C09471Ee39C7E30a067952FcC89c8922f9Ab53", "0x2db0E83599a91b508Ac268a6197b8B14F5e72840", "0xC5cfaDA84E902aD92DD40194f0883ad49639b023"]
    },
    {
      id: "polygon-curve",
      label: "Curve \xB7 Polygon",
      kind: "curve",
      chainId: 137,
      rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org", "https://rpc-mainnet.matic.quiknode.pro", "https://1rpc.io/matic"],
      registries: ["0x1764ee18e8B3ccA4787249Ceb249356192594585", "0x98EE851a00abeE0d95D08cF4CA2BdCE32aeaAF7F", "0x722272D36ef0Da72FF51c5A65Db7b870E2e8D4ee", "0x094d12e5b541784701FD8d65F11fc0598FBC6332", "0xE5De15A9C9bBedb4F5EC13B131E61245f2983A69"]
    },
    {
      id: "base-curve",
      label: "Curve \xB7 Base",
      kind: "curve",
      chainId: 8453,
      rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"],
      registries: ["0xd2002373543Ce3527023C75e7518C274A51ce712", "0xc9Fe0C63Af9A39402e8a5514f9c43Af0322b665F", "0xA5961898870943c68037F6848d2D866Ed2016bcB", "0x3093f9B57A428F3EB6285a589cb35bEA6e78c336"]
    },
    {
      id: "arb-curve",
      label: "Curve \xB7 Arbitrum",
      kind: "curve",
      chainId: 42161,
      rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"],
      registries: ["0x9AF14D26075f142eb3F292D5065EB3faa646167b", "0x98EE851a00abeE0d95D08cF4CA2BdCE32aeaAF7F", "0xbC0797015fcFc47d9C1856639CaE50D0e69FbEE8", "0xb17b674D9c5CB2e441F8e196a2f048A81355d031", "0x445FE580eF8d70FF569aB36e80c647af338db351"]
    },
    {
      id: "avax-curve",
      label: "Curve \xB7 Avalanche",
      kind: "curve",
      chainId: 43114,
      rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"],
      registries: ["0x1764ee18e8B3ccA4787249Ceb249356192594585", "0x6A8cbed756804B16E05E741eDaBd5cB544AE21bf", "0x98EE851a00abeE0d95D08cF4CA2BdCE32aeaAF7F", "0x3d6cB2F6DcF47CDd9C13E4e3beAe9af041d8796a", "0xb17b674D9c5CB2e441F8e196a2f048A81355d031", "0x8474DdbE98F5aA3179B3B3F5942D724aFcdec9f6"]
    }
  ]
};

// ../engine/clamm-venues.example.json
var clamm_venues_example_default = {
  schema: "realdex.clamm-venues.v1",
  venues: [
    {
      id: "avax-sushi-v3",
      label: "SushiSwap V3 \xB7 Avalanche",
      kind: "clamm",
      style: "fee-v1",
      chainId: 43114,
      rpcs: [
        "https://avalanche-c-chain-rpc.publicnode.com",
        "https://avalanche.drpc.org",
        "https://avax.api.pocket.network",
        "https://api.avax.network/ext/bc/C/rpc"
      ],
      factory: "0x3e603C14aF37EBdaD31709C4f848Fc6aD5BEc715",
      quoter: "0xb1E835Dc2785b52265711e17fCCb0fd018226a6e",
      router: "0x8E4638eefee96732C56291fBF48bBB98725c6b31",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "arb-sushi-v3",
      label: "SushiSwap V3 \xB7 Arbitrum",
      kind: "clamm",
      style: "fee-v1",
      chainId: 42161,
      rpcs: [
        "https://arb1.arbitrum.io/rpc",
        "https://arbitrum.drpc.org",
        "https://arbitrum-one-rpc.publicnode.com"
      ],
      factory: "0x1af415a1EbA07a4986a52B6f2e7dE7003D82231e",
      quoter: "0x0524E833cCD057e4d7A296e3aaAb9f7675964Ce1",
      router: "0x8A21F6768C1f8075791D08546Dadf6daA0bE820c",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "base-sushi-v3",
      label: "SushiSwap V3 \xB7 Base",
      kind: "clamm",
      style: "fee-v1",
      chainId: 8453,
      rpcs: [
        "https://base-rpc.publicnode.com",
        "https://base.drpc.org",
        "https://mainnet.base.org"
      ],
      factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
      quoter: "0xb1E835Dc2785b52265711e17fCCb0fd018226a6e",
      router: "0xFB7eF66a7e61224DD6FcD0D7d9C3be5C8B049b9f",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "polygon-sushi-v3",
      label: "SushiSwap V3 \xB7 Polygon",
      kind: "clamm",
      style: "fee-v1",
      chainId: 137,
      rpcs: [
        "https://polygon-bor-rpc.publicnode.com",
        "https://polygon.drpc.org",
        "https://rpc-mainnet.matic.quiknode.pro",
        "https://1rpc.io/matic"
      ],
      factory: "0x917933899c6a5F8E37F31E19f92CdBFF7e8FF0e2",
      quoter: "0xb1E835Dc2785b52265711e17fCCb0fd018226a6e",
      router: "0x0aF89E1620b96170e2a9D0b68fEebb767eD044c3",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "polygon-ramses-cl",
      label: "Ramses CL \xB7 Polygon",
      kind: "clamm",
      style: "ramses",
      chainId: 137,
      rpcs: [
        "https://polygon-bor-rpc.publicnode.com",
        "https://polygon.drpc.org",
        "https://rpc-mainnet.matic.quiknode.pro",
        "https://1rpc.io/matic"
      ],
      factory: "0x2Bef16A0081565E72100D73CBe19B1Bd2d802380",
      quoter: "0x3c4532424Eb018013595e4960Fd3de5397B6f571",
      router: "0xdcD5F77697914E27f56FD263EF82923C8524AbAc",
      params: [
        1,
        5,
        10,
        50,
        100,
        200
      ]
    },
    {
      id: "op-sushi-v3",
      label: "SushiSwap V3 \xB7 Optimism",
      kind: "clamm",
      style: "fee-v1",
      chainId: 10,
      rpcs: [
        "https://optimism-rpc.publicnode.com",
        "https://mainnet.optimism.io",
        "https://1rpc.io/op"
      ],
      factory: "0x9c6522117e2ed1fE5bdb72bb0eD5E3f2bdE7DBe0",
      quoter: "0xb1E835Dc2785b52265711e17fCCb0fd018226a6e",
      router: "0x8c32Fd078B89Eccb06B40289A539D84A4aA9FDA6",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "eth-sushi-v3",
      label: "SushiSwap V3 \xB7 Ethereum",
      kind: "clamm",
      style: "fee-v1",
      chainId: 1,
      rpcs: [
        "https://ethereum-rpc.publicnode.com",
        "https://eth.drpc.org",
        "https://eth.rpc.blxrbdn.com",
        "https://ethereum.reth.rs/rpc"
      ],
      factory: "0xbACEB8eC6b9355Dfc0269C18bac9d6E2Bdc29C4F",
      quoter: "0x64e8802FE490fa7cc61d3463958199161Bb608A7",
      router: "0x2E6cd2d30aa43f40aa81619ff4b6E0a41479B13F",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "linea-sushi-v3",
      label: "SushiSwap V3 \xB7 Linea",
      kind: "clamm",
      style: "fee-v1",
      chainId: 59144,
      rpcs: [
        "https://rpc.linea.build",
        "https://linea-rpc.publicnode.com",
        "https://1rpc.io/linea"
      ],
      factory: "0xc35DADB65012eC5796536bD9864eD8773aBc74C4",
      quoter: "0xFB7eF66a7e61224DD6FcD0D7d9C3be5C8B049b9f",
      router: "0xb1E835Dc2785b52265711e17fCCb0fd018226a6e",
      params: [
        100,
        500,
        3e3,
        1e4
      ]
    },
    {
      id: "linea-nile-cl",
      label: "Nile CL \xB7 Linea",
      kind: "clamm",
      style: "fee-v1",
      chainId: 59144,
      rpcs: [
        "https://rpc.linea.build",
        "https://linea-rpc.publicnode.com",
        "https://1rpc.io/linea"
      ],
      factory: "0xAAA32926fcE6bE95ea2c51cB4Fcb60836D320C42",
      quoter: "0xAAAEA10b0e6FBe566FE27c3A023DC5D8cA6Bca3d",
      router: "0xAAAE99091Fbb28D400029052821653C1C752483B",
      params: [
        100,
        250,
        3e3,
        1e4
      ]
    },
    {
      id: "avax-pharaoh-cl",
      label: "Pharaoh CL \xB7 Avalanche",
      kind: "clamm",
      style: "ramses",
      chainId: 43114,
      rpcs: [
        "https://avalanche-c-chain-rpc.publicnode.com",
        "https://avalanche.drpc.org",
        "https://avax.api.pocket.network",
        "https://api.avax.network/ext/bc/C/rpc"
      ],
      factory: "0xAE6E5c62328ade73ceefD42228528b70c8157D0d",
      quoter: "0xB7297301b7CC659BB96D51754643A0Df6eEA2138",
      router: "0xc8B8fCbDb5C019D7802fFb0b39603395D7d3915c",
      params: [
        1,
        5,
        10,
        50,
        100,
        200
      ]
    },
    {
      id: "linea-etherex-cl",
      label: "Etherex CL \xB7 Linea",
      kind: "clamm",
      style: "ramses",
      chainId: 59144,
      rpcs: [
        "https://rpc.linea.build",
        "https://linea-rpc.publicnode.com",
        "https://1rpc.io/linea"
      ],
      factory: "0xAe334f70A7FC44FCC2df9e6A37BC032497Cf80f1",
      quoter: "0xE660C95E17884b6C81B01445EFC24556f8ABa037",
      router: "0x8BE024b5c546B5d45CbB23163e1a4dca8fA5052A",
      params: [
        1,
        5,
        10,
        50,
        100,
        200
      ]
    },
    {
      id: "arb-camelot-v3",
      label: "Camelot V3 \xB7 Arbitrum",
      kind: "clamm",
      style: "algebra",
      chainId: 42161,
      rpcs: [
        "https://arb1.arbitrum.io/rpc",
        "https://arbitrum.drpc.org",
        "https://arbitrum-one-rpc.publicnode.com"
      ],
      factory: "0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B",
      quoter: "0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E",
      router: "0x1F721E2E82F6676FCE4eA07A5958cF098D339e18",
      params: []
    },
    {
      id: "polygon-quickswap-v3",
      label: "QuickSwap V3 \xB7 Polygon",
      kind: "clamm",
      style: "algebra",
      chainId: 137,
      rpcs: [
        "https://polygon-bor-rpc.publicnode.com",
        "https://polygon.drpc.org",
        "https://rpc-mainnet.matic.quiknode.pro",
        "https://1rpc.io/matic"
      ],
      factory: "0x411b0fAcC3489691f28ad58c47006AF5E3Ab3A28",
      quoter: "0xa15F0D7377B2A0C0c10db057f641beD21028FC89",
      router: "0xf5b509bB0909a69B1c207E495f687a596C168E12",
      params: []
    },
    {
      id: "linea-lynex-v3",
      label: "Lynex V3 \xB7 Linea",
      kind: "clamm",
      style: "algebra-struct",
      chainId: 59144,
      rpcs: [
        "https://rpc.linea.build",
        "https://linea-rpc.publicnode.com",
        "https://1rpc.io/linea"
      ],
      factory: "0x622b2c98123D303ae067DB4925CD6282B3A08D0F",
      quoter: "0xcE829655b864E56fc34B783874cf9590053A0640",
      router: "0x3921e8cb45B17fC029A0a6dE958330ca4e583390",
      params: []
    },
    {
      id: "avax-pangolin-v3",
      label: "Pangolin V3 \xB7 Avalanche",
      kind: "clamm",
      style: "fee-dyn",
      chainId: 43114,
      rpcs: [
        "https://avalanche-c-chain-rpc.publicnode.com",
        "https://avalanche.drpc.org",
        "https://avax.api.pocket.network",
        "https://api.avax.network/ext/bc/C/rpc"
      ],
      factory: "0x1128F23D0bc0A8396E9FBC3c0c68f5EA228B8256",
      quoter: "0xA86522CCc412dBC4FA10991900FE46De95983822",
      router: "0x5485A0751a249225D3bA2f6f296551507e22547f",
      params: [
        100,
        500,
        2500
      ]
    },
    {
      id: "avax-blackhole-cl",
      label: "Blackhole CL \xB7 Avalanche",
      kind: "clamm",
      style: "algebra-integral",
      chainId: 43114,
      rpcs: [
        "https://avalanche-c-chain-rpc.publicnode.com",
        "https://avalanche.drpc.org",
        "https://avax.api.pocket.network",
        "https://api.avax.network/ext/bc/C/rpc"
      ],
      factory: "0x512eb749541B7cf294be882D636218c84a5e9E5F",
      quoter: "0x3e182bcf14Be6142b9217847ec1112e3c39Eb689",
      router: "0xaBfc48e8BED7b26762745f3139555F320119709d",
      params: [
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9
      ],
      deployers: [
        "0x43c4b7BD4C173992C6711c631859A2EAC84BF8Db",
        "0x48b1d49fB891bAb3543Db6e902cC54726A133acE",
        "0x14E4E36f70ff06DC874F0e827B174ced91e51Cc8",
        "0x5ef3876cA93b93c9BcfD637783Ed99412b1efF43",
        "0x0AFf494476Dc74CF7BB5Dd005c2B1fE7Be76efA2",
        "0xDcFccf2e8c4EfBba9127B80eAc76c5A122125d29",
        "0x58b05074D52D1a84D8FfDAddA3c1b652e8C56994",
        "0xf9221dE143A0E57c324bF2a0f281e605e845D767",
        "0x5D433A94A4a2aA8f9AA34D8D15692Dc2E9960584"
      ]
    }
  ]
};

// ../engine/xsplit-note.ts
function xsplitNote(route, partialFillPossible) {
  const legs = route.planner.legs.length, txs = xsplitApprovalKeys(route).length + xsplitPermitCount(route) + legs;
  return `${legs}\u672C\u306B\u5206\u3051\u3066\u4EA4\u63DB\u3057\u307E\u3059\uFF08\u53D6\u5F15${txs}\u56DE\u30FB\u5404\u672C\u306B\u6700\u4F4E\u53D7\u53D6\u304C\u3042\u308A\u307E\u3059\uFF09\u3002${partialFillPossible ? "\u9014\u4E2D\u3067\u6B62\u307E\u308B\u3068\u3001\u4E00\u90E8\u3060\u3051\u4EA4\u63DB\u6E08\u307F\u306B\u306A\u308A\u307E\u3059\u3002" : "\u4E00\u62EC\u3067\u5B9F\u884C\u3055\u308C\u3001\u4E00\u90E8\u3060\u3051\u4EA4\u63DB\u6E08\u307F\u306B\u306F\u306A\u308A\u307E\u305B\u3093\u3002"}`;
}
function xsplitRouteLabel(route) {
  return `\u5206\u5272 ${route.planner.legs.length}\u7D4C\u8DEF\uFF08${route.planner.legs.map((l) => l.route.label).join("\u30FB")}\uFF09`;
}

// ../engine/pair-chart.ts
var V3_SWAP_TOPIC = id("Swap(address,address,int256,int256,uint160,uint128,int24)");
var CHART_INTERVALS = [60, 300, 900, 3600, 14400, 86400];
var CHART_MAX_CANDLES = 72;
var CONFIRMATIONS3 = 2;
var ZERO15 = "0x0000000000000000000000000000000000000000";
var FACTORY7 = new Interface(["function getPool(address,address,uint24) view returns (address)"]);
var POOL7 = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function liquidity() view returns (uint128)", "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)", "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128)"]);
var ORACLE_LOOKBACKS = [86400, 43200, 21600, 10800, 3600];
var CHART_MIN_TRADE_WINDOW = 21600;
var Q96 = 2 ** 96;
var normalize12 = (value) => {
  if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw new Error("CHART_ADDRESS_INVALID");
  return getAddress(value.toLowerCase()).toLowerCase();
};
var isWord10 = (value) => /^0x[0-9a-f]{64,}$/i.test(value);
var wordAt = (data, index) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
var wordAddress15 = (data) => {
  if (!isWord10(data)) throw new Error("V01_PRICE_RPC_FAILED");
  return "0x" + data.slice(2 + 24, 2 + 64).toLowerCase();
};
var isReverted = (error) => error instanceof Error && error.message === "V01_PRICE_RPC_REVERTED";
var rawPrice = (sqrtPriceX96) => {
  if (sqrtPriceX96 <= 0n) return null;
  const root = Number(sqrtPriceX96) / Q96;
  const price = root * root;
  return Number.isFinite(price) && price > 0 ? price : null;
};
var humanPrice = (sqrtPriceX96, baseIsToken0, dec0, dec1) => fromRaw(rawPrice(sqrtPriceX96), baseIsToken0, dec0, dec1);
var fromRaw = (raw, baseIsToken0, dec0, dec1) => {
  if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
  const token1PerToken0 = raw * 10 ** (dec0 - dec1);
  const price = baseIsToken0 ? token1PerToken0 : 1 / token1PerToken0;
  return Number.isFinite(price) && price > 0 ? price : null;
};
async function findChartPool(input) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const endpoints = distinctEndpoints(input.endpoints);
  const a = normalize12(input.tokenA), b2 = normalize12(input.tokenB);
  if (a === b2) throw new Error("CHART_PAIR_INVALID");
  const venues2 = input.v3Venues.filter((v) => v.chainId === input.chainId);
  if (!venues2.length) return null;
  const [chain3] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_chainId", [], fetchImpl, spareLeft ? 0 : 2);
    if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) throw new Error("V01_PRICE_RPC_FAILED");
    return BigInt(value);
  }, (value) => value.toString());
  if (chain3 !== BigInt(input.chainId)) throw new Error("CHART_CHAIN_MISMATCH");
  const heads = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_blockNumber", [], fetchImpl, spareLeft ? 0 : 2);
    if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) throw new Error("V01_PRICE_RPC_FAILED");
    return Number(BigInt(value));
  }, () => "");
  const head = Math.min(...heads) - CONFIRMATIONS3;
  if (!(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
  const [lo, hi] = BigInt(a) < BigInt(b2) ? [a, b2] : [b2, a];
  const candidates = venues2.flatMap((venue) => venue.feeTiers.map((fee) => ({ venue, fee })));
  const found = await Promise.all(candidates.map(async ({ venue, fee }) => {
    const call = (to, data) => agreedCall(endpoints, to, data, head, fetchImpl);
    let listed;
    try {
      listed = wordAddress15(await call(normalize12(venue.factory), FACTORY7.encodeFunctionData("getPool", [a, b2, fee])));
    } catch (error) {
      if (isReverted(error)) return null;
      throw error;
    }
    if (listed === ZERO15) return null;
    const [t0, t1, liq] = await Promise.all(["token0", "token1", "liquidity"].map((name) => call(listed, POOL7.encodeFunctionData(name))));
    if (wordAddress15(t0) !== lo || wordAddress15(t1) !== hi || !isWord10(liq)) throw new Error("V3_IDENTITY_MISMATCH");
    const liquidity = wordAt(liq, 0);
    if (liquidity <= 0n) return null;
    return { chainId: input.chainId, address: listed, token0: lo, token1: hi, fee, venue: venue.label.split(" \xB7 ")[0], liquidity };
  }));
  let best = null;
  for (const pool2 of found) if (pool2 && (!best || pool2.liquidity > best.liquidity)) best = pool2;
  if (!best) return null;
  const { liquidity: _liquidity, ...pool } = best;
  void _liquidity;
  return pool;
}
function tradeFromV3Log(log, pool, base, quote, time) {
  if (log.removed || log.topics?.[0]?.toLowerCase() !== V3_SWAP_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-f]{320}$/i.test(log.data)) return null;
  const baseIsToken0 = base.address === pool.token0;
  const amount0 = BigInt.asIntN(256, wordAt(log.data, 0)), amount1 = BigInt.asIntN(256, wordAt(log.data, 1));
  const sqrtPrice = wordAt(log.data, 2);
  if (sqrtPrice >= 1n << 160n) return null;
  const price = humanPrice(sqrtPrice, baseIsToken0, baseIsToken0 ? base.decimals : quote.decimals, baseIsToken0 ? quote.decimals : base.decimals);
  if (price === null) return null;
  const baseAmount = baseIsToken0 ? amount0 : amount1;
  const volume = Number(baseAmount < 0n ? -baseAmount : baseAmount) / 10 ** base.decimals;
  return { time, price, volume };
}
var CHART_KEY_PREFIX = "chart.v1:";
var CHART_RETENTION_SECONDS = 7 * 86400;
var MAX_BUCKETS = CHART_RETENTION_SECONDS / 60 + 120;
var MAX_GAPS = 500;
var chartKey = (pool) => CHART_KEY_PREFIX + pool.chainId + ":" + pool.address;
var num = (v) => typeof v === "number" && Number.isFinite(v);
function parseChartRecord(text) {
  if (typeof text !== "string") return null;
  try {
    const r = JSON.parse(text);
    if (!r || typeof r !== "object" || Array.isArray(r) || r.v !== 1) return null;
    const keys = Object.keys(r);
    if (keys.length !== 6 || ["v", "head", "headTime", "writtenAt", "buckets", "gaps"].some((k) => !keys.includes(k))) return null;
    if (!Number.isSafeInteger(r.head) || r.head < 0 || !Number.isSafeInteger(r.headTime) || r.headTime <= 0 || !num(r.writtenAt)) return null;
    if (!Array.isArray(r.buckets) || r.buckets.length > MAX_BUCKETS || !Array.isArray(r.gaps) || r.gaps.length > MAX_GAPS) return null;
    let last = -1;
    for (const b2 of r.buckets) {
      if (!Array.isArray(b2) || b2.length !== 6 || !b2.every(num)) return null;
      const [t, o, h, l, c, vol] = b2;
      if (!Number.isInteger(t) || t % 60 !== 0 || t <= last || o <= 0 || h <= 0 || l <= 0 || c <= 0 || h < l || h < o || h < c || l > o || l > c || vol < 0) return null;
      last = t;
    }
    for (const g of r.gaps) if (!Array.isArray(g) || g.length !== 2 || !Number.isInteger(g[0]) || !Number.isInteger(g[1]) || g[0] > g[1]) return null;
    return r;
  } catch {
    return null;
  }
}
async function pruneChartStore(store, keep = 8) {
  if (!store.keys || !store.delete) return 0;
  const keys = (await store.keys()).filter((k) => k.startsWith(CHART_KEY_PREFIX));
  const rows = await Promise.all(keys.map(async (key) => {
    let at = 0;
    try {
      at = parseChartRecord(await store.get(key))?.writtenAt ?? 0;
    } catch {
    }
    return { key, at };
  }));
  rows.sort((a, b2) => b2.at - a.at);
  const drop = rows.slice(Math.max(0, keep));
  for (const row of drop) await store.delete(row.key);
  return drop.length;
}
function poolTradeFromLog(log, dec0, dec1, time) {
  if (log.removed || log.topics?.[0]?.toLowerCase() !== V3_SWAP_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-f]{320}$/i.test(log.data)) return null;
  const sqrtPrice = wordAt(log.data, 2);
  if (sqrtPrice >= 1n << 160n) return null;
  const price = fromRaw(rawPrice(sqrtPrice), true, dec0, dec1);
  if (price === null) return null;
  const amount0 = BigInt.asIntN(256, wordAt(log.data, 0));
  return { time, price, volume0: Number(amount0 < 0n ? -amount0 : amount0) / 10 ** dec0 };
}
function mergeTrades(buckets, trades) {
  const byMinute = new Map(buckets.map((b2) => [b2[0], [...b2]]));
  for (const t of trades) {
    const minute = Math.floor(t.time / 60) * 60;
    const b2 = byMinute.get(minute);
    if (b2) {
      b2[2] = Math.max(b2[2], t.price);
      b2[3] = Math.min(b2[3], t.price);
      b2[4] = t.price;
      b2[5] += t.volume0;
    } else byMinute.set(minute, [minute, t.price, t.price, t.price, t.price, t.volume0]);
  }
  return [...byMinute.values()].sort((a, b2) => a[0] - b2[0]);
}
function candlesFromBuckets(buckets, interval, baseIsToken0) {
  const candles = [];
  for (const [minute, o0, h0, l0, c0, v0] of buckets) {
    const [o, h, l, c] = baseIsToken0 ? [o0, h0, l0, c0] : [1 / o0, 1 / l0, 1 / h0, 1 / c0];
    const volume = baseIsToken0 ? v0 : v0 * c0;
    const time = Math.floor(minute / interval) * interval;
    const last = candles[candles.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, h);
      last.low = Math.min(last.low, l);
      last.close = c;
      last.volume += volume;
    } else {
      const open = last ? last.close : o;
      candles.push({ time, open, high: Math.max(h, open), low: Math.min(l, open), close: c, volume });
    }
  }
  return candles;
}
async function readStoredChart(input) {
  const { pool, base, quote, store, fetchImpl } = input;
  const baseIsToken0 = base.address === pool.token0;
  const [dec0, dec1] = baseIsToken0 ? [base.decimals, quote.decimals] : [quote.decimals, base.decimals];
  const key = chartKey(pool);
  let record = null;
  try {
    record = parseChartRecord(await store.get(key));
  } catch {
  }
  const window = await readAgreedLogs({ endpoints: input.endpoints, address: pool.address, topic: V3_SWAP_TOPIC, withFromTime: true, ...record ? { fromBlockMin: record.head + 1, skipFromTimeAtMin: true } : {}, fetchImpl });
  const advanced = !record || window.head > record.head;
  const head = advanced ? window.head : record.head, headTime = advanced ? window.headTime : record.headTime;
  let buckets = record?.buckets ?? [];
  let gaps = record?.gaps ?? [];
  let newTrades = 0;
  if (advanced) {
    const contiguous = !!record && window.fromBlock === record.head + 1;
    const anchorBlock = contiguous ? record.head : window.fromBlock;
    const anchorTime = contiguous ? record.headTime : window.fromTime ?? window.headTime;
    if (record && !contiguous) gaps = [...gaps, [Math.floor(record.headTime / 60) * 60, Math.floor(anchorTime / 60) * 60]];
    const span = window.head - anchorBlock;
    const timeOf = (block) => span > 0 ? anchorTime + (block - anchorBlock) * (window.headTime - anchorTime) / span : window.headTime;
    const trades = window.logs.map((log) => poolTradeFromLog(log, dec0, dec1, timeOf(Number(BigInt(log.blockNumber))))).filter((t) => t !== null);
    buckets = mergeTrades(buckets, trades);
    newTrades = trades.length;
  }
  const cutoff = Math.floor((headTime - CHART_RETENTION_SECONDS) / 60) * 60;
  buckets = buckets.filter((b2) => b2[0] >= cutoff);
  gaps = gaps.filter((g) => g[1] >= cutoff);
  let stored2 = false;
  try {
    await store.set(key, JSON.stringify({ v: 1, head, headTime, writtenAt: Date.now(), buckets, gaps }));
    stored2 = true;
  } catch {
  }
  const fromTime = buckets.length ? buckets[0][0] : headTime;
  const storedSpan = headTime - fromTime;
  const slot0 = await agreedCall(window.endpoints, pool.address, POOL7.encodeFunctionData("slot0"), window.head, fetchImpl);
  if (!isWord10(slot0)) throw new Error("V01_PRICE_RPC_FAILED");
  const lastPrice = humanPrice(wordAt(slot0, 0), baseIsToken0, dec0, dec1);
  const lookback = storedSpan >= 86400 ? 0 : await oracleLookback(window.endpoints, pool.address, window.head, storedSpan, fetchImpl);
  if (lookback > storedSpan) {
    const oracle = await readOracleCandles(window.endpoints, pool.address, window.head, window.headTime, lookback, baseIsToken0, dec0, dec1, fetchImpl);
    return { pool, ...oracle, lastPrice, trades: 0, source: "oracle", gaps: gaps.length, stored: stored2 };
  }
  const intervalSeconds = chooseInterval(storedSpan);
  return { pool, candles: candlesFromBuckets(buckets, intervalSeconds, baseIsToken0), intervalSeconds, fromTime, toTime: headTime, lastPrice, trades: newTrades, source: "trades", gaps: gaps.length, stored: stored2 };
}
async function oracleLookback(endpoints, pool, head, logSeconds, fetchImpl) {
  if (logSeconds >= CHART_MIN_TRADE_WINDOW) return 0;
  for (const seconds of ORACLE_LOOKBACKS) {
    if (seconds <= logSeconds) break;
    try {
      await agreedCall(endpoints, pool, POOL7.encodeFunctionData("observe", [[seconds, 0]]), head, fetchImpl);
      return seconds;
    } catch (error) {
      if (!isReverted(error)) throw error;
    }
  }
  return 0;
}
async function readOracleCandles(endpoints, pool, head, headTime, lookback, baseIsToken0, dec0, dec1, fetchImpl) {
  const intervalSeconds = chooseInterval(lookback);
  const count = Math.floor(lookback / intervalSeconds);
  const ago = Array.from({ length: count + 1 }, (_, i) => (count - i) * intervalSeconds);
  const raw = await agreedCall(endpoints, pool, POOL7.encodeFunctionData("observe", [ago]), head, fetchImpl);
  let cumulatives;
  try {
    cumulatives = POOL7.decodeFunctionResult("observe", raw)[0].map(BigInt);
  } catch {
    throw new Error("V01_PRICE_RPC_FAILED");
  }
  if (cumulatives.length !== ago.length) throw new Error("V01_PRICE_RPC_FAILED");
  const averages = [];
  for (let i = 0; i < count; i++) {
    const price = fromRaw(1.0001 ** (Number(cumulatives[i + 1] - cumulatives[i]) / intervalSeconds), baseIsToken0, dec0, dec1);
    if (price === null) throw new Error("V01_PRICE_RPC_FAILED");
    averages.push(price);
  }
  const fromTime = headTime - count * intervalSeconds;
  const candles = averages.map((close, i) => {
    const open = i === 0 ? close : averages[i - 1];
    return { time: fromTime + i * intervalSeconds, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 0 };
  });
  return { candles, intervalSeconds, fromTime, toTime: headTime };
}
function chartEndpoints(chainId) {
  const lists = [
    ...Object.entries(CCTP_V2_CHAINS).map(([id2, c]) => ({ chainId: Number(id2), rpcs: c.rpcs })),
    ...Object.entries(ACROSS_CHAINS).map(([id2, c]) => ({ chainId: Number(id2), rpcs: c.rpcs })),
    ...parseMarketList(market_list_example_default),
    ...parseV3Venues(v3_venues_example_default),
    ...parseSolidlyVenues(solidly_venues_example_default),
    ...parseWoofiVenues(woofi_venues_example_default),
    ...parseV4Venues(v4_venues_example_default),
    ...parseDodoVenues(dodo_venues_example_default),
    ...parsePsmVenues(psm_venues_example_default)
  ];
  const allowed = new Set(lists.flatMap((l) => l.rpcs));
  const seen = /* @__PURE__ */ new Set(), out = [];
  for (const list of lists) {
    if (list.chainId !== chainId) continue;
    for (const url of list.rpcs) {
      const key = url.replace(/\/+$/, "");
      if (!allowed.has(url) || seen.has(key)) continue;
      seen.add(key);
      out.push(url);
    }
  }
  return out;
}
function chooseInterval(seconds) {
  for (const interval of CHART_INTERVALS) if (Math.ceil(Math.max(0, seconds) / interval) <= CHART_MAX_CANDLES) return interval;
  return CHART_INTERVALS[CHART_INTERVALS.length - 1];
}
async function readPairChart(input) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const pool = { ...input.pool, address: normalize12(input.pool.address), token0: normalize12(input.pool.token0), token1: normalize12(input.pool.token1) };
  const base = { address: normalize12(input.base.address), decimals: input.base.decimals };
  const quote = { address: normalize12(input.quote.address), decimals: input.quote.decimals };
  for (const d of [base.decimals, quote.decimals]) if (!Number.isInteger(d) || d < 0 || d > 36) throw new Error("CHART_DECIMALS_INVALID");
  const tokens = [pool.token0, pool.token1];
  if (base.address === quote.address || !tokens.includes(base.address) || !tokens.includes(quote.address)) throw new Error("CHART_PAIR_INVALID");
  if (input.store) return readStoredChart({ endpoints: input.endpoints, pool, base, quote, store: input.store, fetchImpl });
  const window = await readAgreedLogs({ endpoints: input.endpoints, address: pool.address, topic: V3_SWAP_TOPIC, withFromTime: true, fetchImpl });
  const fromTime = window.fromTime ?? window.headTime, toTime = window.headTime;
  const span = window.head - window.fromBlock;
  const timeOf = (block) => span > 0 ? fromTime + (block - window.fromBlock) * (toTime - fromTime) / span : toTime;
  const trades = window.logs.map((log) => tradeFromV3Log(log, pool, base, quote, timeOf(Number(BigInt(log.blockNumber))))).filter((t) => t !== null);
  const intervalSeconds = chooseInterval(toTime - fromTime);
  const baseIsToken0 = base.address === pool.token0;
  const [dec0, dec1] = baseIsToken0 ? [base.decimals, quote.decimals] : [quote.decimals, base.decimals];
  const lookback = await oracleLookback(window.endpoints, pool.address, window.head, toTime - fromTime, fetchImpl);
  const slot0 = await agreedCall(window.endpoints, pool.address, POOL7.encodeFunctionData("slot0"), window.head, fetchImpl);
  if (!isWord10(slot0)) throw new Error("V01_PRICE_RPC_FAILED");
  const lastPrice = humanPrice(wordAt(slot0, 0), baseIsToken0, dec0, dec1);
  if (lookback > toTime - fromTime) {
    const oracle = await readOracleCandles(window.endpoints, pool.address, window.head, window.headTime, lookback, baseIsToken0, dec0, dec1, fetchImpl);
    return { pool, ...oracle, lastPrice, trades: 0, source: "oracle", gaps: 0, stored: false };
  }
  return { pool, candles: toCandlesBy(trades, intervalSeconds, (t) => t.volume), intervalSeconds, fromTime, toTime, lastPrice, trades: trades.length, source: "trades", gaps: 0, stored: false };
}

// ../engine/price-in-usdc.ts
var PRICE_TIMEOUT_MS = 8e3;
var PRICE_CACHE_MS = 6e4;
var PRICE_REFERENCE_USDC = 300000000n;
var ACCEPT_MIN = 10000000n;
var ACCEPT_MAX = 1000000000n;
var DEAD = "0x000000000000000000000000000000000000dead";
var ZERO16 = "0x0000000000000000000000000000000000000000";
var venueLists = null;
var venues = () => venueLists ??= {
  v2Markets: parseMarketList(market_list_example_default),
  v3Venues: parseV3Venues(v3_venues_example_default),
  solidlyVenues: parseSolidlyVenues(solidly_venues_example_default),
  woofiVenues: parseWoofiVenues(woofi_venues_example_default),
  dodoVenues: parseDodoVenues(dodo_venues_example_default),
  psmVenues: parsePsmVenues(psm_venues_example_default),
  v4Venues: parseV4Venues(v4_venues_example_default),
  lbVenues: parseLbVenues(lb_venues_example_default),
  blackholeVenues: parseBlackholeVenues(blackhole_venues_example_default),
  clammVenues: parseClammVenues(clamm_venues_example_default),
  curveVenues: parseCurveVenues(curve_venues_example_default)
};
var cache = /* @__PURE__ */ new Map();
var inflight = /* @__PURE__ */ new Map();
function clearPriceInUsdcCache() {
  cache.clear();
  inflight.clear();
}
var usdcAddress = (chainId) => {
  const a = CCTP_V2_CHAINS[chainId]?.usdc ?? ACROSS_CHAINS[chainId]?.tokens.USDC;
  return a ? a.toLowerCase() : null;
};
var rpcsOf = (chainId) => [...CCTP_V2_CHAINS[chainId]?.rpcs ?? ACROSS_CHAINS[chainId]?.rpcs ?? chartEndpoints(chainId) ?? []];
function parseAmount(amount) {
  try {
    if (typeof amount === "bigint") return amount >= 0n ? amount : null;
    if (typeof amount === "string" && /^[0-9]{1,78}$/.test(amount.trim())) return BigInt(amount.trim());
  } catch {
  }
  return null;
}
async function quoteOnce(chainId, token2, usdc, amountIn, hardMs, deps, readers) {
  const plan = deps.plan ?? planCrosschain;
  const result = await plan({
    from: { chainId, token: token2, amount: amountIn },
    to: { chainId, token: usdc },
    recipient: DEAD,
    account: DEAD,
    ...venues(),
    readers,
    slippageBps: 50,
    nowSeconds: Math.floor((deps.now?.() ?? Date.now()) / 1e3),
    atomicBatch: false,
    routeHints: kyberRouteHints(),
    searchBudget: { softMs: Math.max(500, Math.floor(hardMs / 2)), hardMs }
  });
  const best = practicalCandidates(result).candidates[0];
  return best && best.expectedOut > 0n ? best.expectedOut : null;
}
async function readRate(chainId, token2, usdc, deps, deadlineAt) {
  const readers = deps.readers ?? liveV2Readers();
  const left = () => deadlineAt - (deps.now?.() ?? Date.now());
  const rpcs = rpcsOf(chainId);
  if (rpcs.length < 2) return null;
  const decimals = (await readPastedToken(chainId, rpcs, token2, readers)).decimals;
  const probe = 10n ** BigInt(decimals);
  if (left() < 800) return null;
  const probeOut = await quoteOnce(chainId, token2, usdc, probe, Math.min(3500, left() - 500), deps, readers);
  if (probeOut === null) return null;
  if (probeOut >= ACCEPT_MIN && probeOut <= ACCEPT_MAX) return { refAmount: probe, refOut: probeOut };
  const refAmount = probe * PRICE_REFERENCE_USDC / probeOut;
  if (refAmount > 0n && left() >= 1500) {
    try {
      const refOut = await quoteOnce(chainId, token2, usdc, refAmount, Math.min(3500, left() - 500), deps, readers);
      if (refOut !== null) return { refAmount, refOut };
    } catch {
    }
  }
  return { refAmount: probe, refOut: probeOut };
}
async function priceInUsdc(chainId, token2, amount, deps = {}) {
  try {
    const amt = parseAmount(amount);
    if (amt === null || !Number.isSafeInteger(chainId) || typeof token2 !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(token2)) return null;
    const usdc = usdcAddress(chainId);
    if (!usdc) return null;
    let addr = token2.toLowerCase();
    if (addr === usdc) return amt;
    if (addr === ZERO16 || addr === NATIVE_TOKEN) {
      const w = CROSSCHAIN_WRAPPED_NATIVE[chainId];
      if (!w) return null;
      addr = w.toLowerCase();
      if (addr === usdc) return amt;
    }
    if (amt === 0n) return 0n;
    const key = `${chainId}:${addr}`, now = deps.now ?? Date.now;
    let rate;
    const hit = cache.get(key);
    if (hit && now() - hit.at < PRICE_CACHE_MS) rate = hit.rate;
    else {
      let pending = inflight.get(key);
      if (!pending) {
        const timeoutMs = deps.timeoutMs ?? PRICE_TIMEOUT_MS;
        const started = now();
        let timer;
        const work = readRate(chainId, addr, usdc, deps, started + timeoutMs).catch(() => null);
        const timeout = new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
        });
        pending = Promise.race([work, timeout]).then((r) => {
          clearTimeout(timer);
          cache.set(key, { at: now(), rate: r });
          return r;
        }, () => {
          clearTimeout(timer);
          return null;
        }).finally(() => {
          inflight.delete(key);
        });
        inflight.set(key, pending);
      }
      rate = await pending;
    }
    return rate ? amt * rate.refOut / rate.refAmount : null;
  } catch {
    return null;
  }
}
export {
  ACROSS_API_HOST,
  ACROSS_ASSET_DECIMALS,
  ACROSS_CHAINS,
  ACROSS_DELIVERS_NATIVE,
  ACROSS_MAX_FEE_PERCENT,
  ACROSS_MAX_FILL_WINDOW_SECONDS,
  ACROSS_MIN_FILL_WINDOW_SECONDS,
  ACROSS_QUOTE_MARGIN_SECONDS,
  ACROSS_REFUSED_CHAIN_IDS,
  ACROSS_SELECTORS,
  AGREED_CALL_KEEP_MS,
  BASE_BLOCK_SECONDS,
  BLACKHOLE_VENUES_SCHEMA,
  CCTP_FAST_MARGIN_MILLI_BPS,
  CCTP_FEE_MAX_AGE_SECONDS,
  CCTP_FINALITY,
  CCTP_V2_CHAINS,
  CHART_INTERVALS,
  CHART_KEY_PREFIX,
  CHART_MAX_CANDLES,
  CHART_MIN_TRADE_WINDOW,
  CHART_RETENTION_SECONDS,
  CLAMM_VENUES_SCHEMA,
  CROSSCHAIN_DEFAULT_SLIPPAGE_BPS,
  CROSSCHAIN_GAS_DIVERGENCE_FACTOR,
  CROSSCHAIN_GAS_UNITS,
  CROSSCHAIN_NEAR_BEST_BPS,
  CROSSCHAIN_PRACTICAL_SECONDS,
  CROSSCHAIN_STATE_SCHEMA,
  CROSSCHAIN_TIME_ESTIMATE_SECONDS,
  CROSSCHAIN_WRAPPED_NATIVE,
  CURVE_VENUES_SCHEMA,
  DEFAULT_FEE_BPS,
  DODO_MAX_POOLS_PER_FACTORY,
  DODO_VENUES_SCHEMA,
  HOP_EARLY_START_MS,
  HOP_HINT_GRACE_MS,
  HOP_WAIT_GAP_BPS,
  KYBER_CHAINS,
  KYBER_HINT_TIMEOUT_MS,
  LB_VENUES_SCHEMA,
  LB_VERSION_V21,
  LB_VERSION_V22,
  MARKET_LIST_SCHEMA,
  MARKET_LIST_SCHEMA_V2,
  MULTICALL_MAX_CHARS,
  MULTICALL_MAX_ITEMS,
  MULTICALL_WINDOW_MS,
  NATIVE_TOKEN,
  PRICE_CACHE_MS,
  PRICE_REFERENCE_USDC,
  PRICE_TIMEOUT_MS,
  PSM_VENUES_SCHEMA,
  QUOTE_AHEAD,
  RPC_BUSY_COOLDOWN_MS,
  RPC_HOST_SLOTS,
  RPC_LONG_BAN_MS,
  RPC_QUOTA_COOLDOWN_MS,
  RPC_RATE_LIMIT_PAUSE_MS,
  RPC_STABLE_TTL_MS,
  SOLIDLY_VENUES_SCHEMA,
  SWAP_TOPIC,
  V2_DEADLINE_SECONDS,
  V2_EXECUTION_CHAIN_IDS,
  V2_JOURNAL_KEY,
  V2_JOURNAL_MAX,
  V2_JOURNAL_STATUSES,
  V2_MAX_SLIPPAGE_BPS,
  V2_SWAP_TOPIC,
  V3_SWAP_TOPIC,
  V3_VENUES_SCHEMA,
  V4_PERMIT2,
  V4_VENUES_SCHEMA,
  WIDEN_BELOW_HINT_BPS,
  WOOFI_VENUES_SCHEMA,
  XHOP_MAX_HOPS,
  XHOP_MAX_MS,
  XHOP_MAX_PATHS,
  XHOP_MIN_GAIN_BPS,
  XHOP_TRIGGER_BPS,
  XSPLIT_BASE_LEGS,
  XSPLIT_CHUNKS,
  XSPLIT_LEG_MIN_GAIN_BPS,
  XSPLIT_MAX_CANDIDATES,
  XSPLIT_MAX_CURVE_CANDIDATES,
  XSPLIT_MAX_LEGS,
  XSPLIT_MAX_MS,
  XSPLIT_MAX_QUOTES,
  XSPLIT_MIN_GAIN_BPS,
  XSPLIT_MIN_IMPACT_BPS,
  XSPLIT_PROBE_DIVISOR,
  XSPLIT_QUOTE_AHEAD,
  XSPLIT_WIDE_MAX_MS,
  acrossAssetOf,
  acrossRecipientFor,
  acrossRelayDataFromRecord,
  acrossRelayHash,
  acrossTokenAddress,
  addressToBytes32,
  advanceCrosschainState,
  agreedAnswers,
  agreedCall,
  agreedLogs,
  assertCctpBurnCalldata,
  assertDistinctPublicRpcEndpoints,
  assertKnownAcrossChain,
  assertV4KeyAcceptable,
  bestRoute,
  bestV2Quote,
  bestV2Route,
  blackhole_venues_example_default as blackholeVenuesExample,
  buildAcrossDepositPlan,
  buildAcrossDepositStep,
  buildBlackholeSwapPlan,
  buildBurnStep,
  buildCctpBurnPlan,
  buildCctpMintPlan,
  buildClammSwapPlan,
  buildCurveSwapPlan,
  buildDestinationSwapStep,
  buildDodoSwapPlan,
  buildLbSwapPlan,
  buildMintStep,
  buildPsmSwapPlan,
  buildSolidlySwapPlan,
  buildSourceSwapStep,
  buildSwapStep,
  buildV2RoutePlan,
  buildV2SwapPlan,
  buildV3SplitSwapPlan,
  buildV3SwapPlan,
  buildV4SwapPlan,
  buildWoofiSwapPlan,
  canTransition,
  candidateKeys,
  candlesFromBuckets,
  cctpMaxFee,
  chartEndpoints,
  checkAcrossQuoteTiming,
  chooseInterval,
  clamm_venues_example_default as clammVenuesExample,
  clearPriceInUsdcCache,
  compareCandidates,
  curveHop,
  curve_venues_example_default as curveVenuesExample,
  decodeSymbol,
  decodeV3Path,
  decodeV4PermitAllowance,
  distinctEndpoints,
  dodo_venues_example_default as dodoVenuesExample,
  encodeCctpV2Message,
  encodeClammPath,
  encodeSlipstreamPath,
  encodeV3Path,
  findChartPool,
  formatUnits,
  formatUsdc,
  hex,
  hintedRoute,
  hopBeatsBest,
  hopMinOut,
  hopPaths,
  hopRouteLabel,
  hopStillHolds,
  hopTriggered,
  hopWorthWaiting,
  isRpcReadFailure,
  isXSplitLeg,
  kyberRouteHints,
  lb_venues_example_default as lbVenuesExample,
  legPools,
  legQuoter,
  liveAcrossQuoteReader,
  liveCctpReaders,
  liveGasPriceReader,
  liveReceiptReader,
  liveV2Readers,
  market_list_example_default as marketListExample,
  mergeRoutes,
  mergeTrades,
  mintRecipientFor,
  newCrosschainState,
  nextCrosschainStep,
  normalizePublicRpcEndpoint,
  noteRpcBusy,
  noteRpcLatency,
  parseAcrossDeposit,
  parseAcrossQuote,
  parseBlackholeVenues,
  parseCctpFees,
  parseCctpV2Message,
  parseChartRecord,
  parseClammVenues,
  parseCrosschainState,
  parseCurveVenues,
  parseDodoVenues,
  parseLbVenues,
  parseMarketList,
  parsePsmVenues,
  parseSolidlyVenues,
  parseUnits,
  parseV2Entry,
  parseV3Venues,
  parseV4Venues,
  parseWoofiVenues,
  pickCandidates,
  pinnedReaders,
  planCrosschain,
  practicalCandidates,
  priceInUsdc,
  pruneChartStore,
  psmBuyCost,
  psmCounterparts,
  psmGemForBuy,
  psmGuessOut,
  psmSellOut,
  psm_venues_example_default as psmVenuesExample,
  quoteBlackholePool,
  quoteBlackholeVenues,
  quoteClammRoute,
  quoteClammVenues,
  quoteCurvePool,
  quoteCurveVenues,
  quoteDodoVenues,
  quoteLbRoute,
  quoteLbVenues,
  quotePsmVenues,
  quoteSolidlyRoute,
  quoteSolidlyVenues,
  quoteV3Path,
  quoteV4Pool,
  quoteV4Venues,
  quoteWoofiVenues,
  rankCandidates,
  readAcrossFill,
  readAcrossQuote,
  readAgreedLogs,
  readCctpFees,
  readPairChart,
  readPastedToken,
  readV01Market,
  readV2Journal,
  readV2Market,
  readV2PairState,
  receivedFromLogs,
  recordV2Sent,
  refreshV2Entry,
  resetRpcPacing,
  revalidateBlackholeSwapPlan,
  revalidateClammSwapPlan,
  revalidateCurveSwapPlan,
  revalidateDodoSwapPlan,
  revalidateLbSwapPlan,
  revalidatePsmSwapPlan,
  revalidateSolidlySwapPlan,
  revalidateV2RoutePlan,
  revalidateV2SwapPlan,
  revalidateV3SplitSwapPlan,
  revalidateV3SwapPlan,
  revalidateV4SwapPlan,
  revalidateWoofiSwapPlan,
  rpc,
  rpcHostLatency,
  rpcHostSlots,
  rpcHostStreak,
  runCrosschain,
  searchCrossVenueSplit,
  searchHopChains,
  setRpcCallGrouping,
  setStableReadStore,
  solidly_venues_example_default as solidlyVenuesExample,
  spotPrice,
  toCandles,
  toCandlesBy,
  tokenWalks,
  tradeFromLog,
  unifyPsmQuote,
  untilPassed,
  updateV2Journal,
  urgentReads,
  urgentReadsActive,
  usdcAddress,
  usdcMintedFromLogs,
  v2AmountOut,
  v2SpotPrice,
  v2TradeFromLog,
  v3_venues_example_default as v3VenuesExample,
  v4ApprovalData,
  v4HookAllowed,
  v4PermitAllowanceCall,
  v4PermitApproveData,
  v4PoolId,
  v4PoolKey,
  v4_venues_example_default as v4VenuesExample,
  verifyAcrossChain,
  verifyCctpChain,
  verifyCctpMessage,
  waitForCctpAttestation,
  waterFill,
  woofi_venues_example_default as woofiVenuesExample,
  wrapProven,
  xhopNote,
  xsplitApprovalKeys,
  xsplitNote,
  xsplitPermitCount,
  xsplitRouteLabel
};
