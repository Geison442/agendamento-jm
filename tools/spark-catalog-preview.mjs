// Offline preview for an operator; contains public catalog values only.
import { initialServices } from "../backend/catalog.mjs";
import { quoteItem } from "../frontend/spark-contracts.mjs";

const items = Object.fromEntries(initialServices.map(item => [item.id, quoteItem(item)]));
console.log(JSON.stringify({ items }, null, 2));
