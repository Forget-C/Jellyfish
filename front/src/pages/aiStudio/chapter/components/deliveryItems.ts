import type { FirstDeliveryReceipt } from '../../../../services/generated'

/** 早期单镜回执没有明细，直接使用批次自身的镜头对应。 */
export function deliveryItems(batch: FirstDeliveryReceipt) {
  return batch.added?.length ? batch.added : [batch]
}
