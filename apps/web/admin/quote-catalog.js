"use strict";

function quoteDraftKey() {
  return crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

// One instance per picker. Configuration previews and the final selection use
// the same currency, device identity and price snapshot.
function quoteCatalogSession({ catalog, devices, currency, language, requestLines }) {
  const sequence = new Map(devices.map(device => [device.device_key, device.device_sequence]));
  let lastSequence = Math.max(0, ...sequence.values());
  const previews = new Map();
  const options = new Map(catalog.options.map(option => [option.id, option]));
  const fetchSelection = choice => {
    const {kind, product_id, option_id, quantity = 1} = choice;
    const body = {kind, product_id, option_id, quantity, currency, language};
    if (kind === "product") {
      body.color = choice.color;
      body.selections = {};
      for (const [field, id] of [["motor", choice.motor_option_id], ["channel", choice.channel_option_id], ["voltage", choice.power_option_id]]) {
        if (id) body.selections[field] = id;
      }
      for (const id of choice.optional_config_ids || []) {
        const option = options.get(id);
        if (!option) throw new Error("该选配已不在目录中，请重新选择。");
        (body.selections[option.category_id] ||= []).push(id);
      }
      body.device_key = choice.device_key;
      if (!sequence.has(body.device_key)) sequence.set(body.device_key, ++lastSequence);
      body.device_sequence = sequence.get(body.device_key);
    } else if (kind === "option") {
      body.device_key = choice.parent_device_key;
      body.device_sequence = sequence.get(body.device_key);
      if (!body.device_sequence) throw new Error("请选择需要添加选配的设备。");
    }
    const key = JSON.stringify(body);
    if (!previews.has(key)) previews.set(key, requestLines(body).catch(error => {
      previews.delete(key);
      throw error;
    }));
    return previews.get(key);
  };
  return {
    previewDevice: fetchSelection,
    async apply(current, choices) {
      const next = current.map(line => ({...line}));
      let position = Math.max(0, ...devices.map(device => device.device_sequence));
      for (const choice of choices) {
        if (choice.kind === "product") sequence.set(choice.device_key, ++position);
      }
      // Resolve all catalog rows before replacing the editor draft.
      for (const choice of choices) {
        const {items} = await fetchSelection(choice);
        for (const item of items) {
          const duplicate = next.find(line => line.kind === item.kind && line.source_id === item.source_id &&
            (item.kind !== "option" || line.parent_device_key === item.parent_device_key) &&
            (item.kind !== "standalone_kit" || line.device_key === item.device_key));
          if (item.kind === "option" && duplicate) throw new Error("该设备已经包含这个选配。");
          if (duplicate && ["standalone_kit", "tool", "accessory"].includes(item.kind)) {
            const quantity = duplicate.quantity + item.quantity;
            if (quantity > 99999) throw new Error("报价行数量不能超过 99999。");
            duplicate.quantity = quantity;
          } else {
            next.push({...item, line_id: "line-" + quoteDraftKey()});
          }
        }
      }
      if (next.length > 1000) throw new Error("报价最多支持 1000 行。");
      return next;
    },
  };
}
