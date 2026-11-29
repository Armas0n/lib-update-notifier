/** Outbound-message port so the digest doesn't depend on grammY internals. */
export type Keyboard = { text: string; callback_data: string }[][];

export interface TelegramSender {
  sendMessage(chatId: number, text: string, keyboard?: Keyboard): Promise<void>;
}
