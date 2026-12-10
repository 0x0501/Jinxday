import type { FeishuHttp } from './http'

export type ReceiveIdType = 'user_id' | 'open_id' | 'chat_id'

export class ImApi {
  constructor(private readonly http: FeishuHttp) {}

  /** POST /im/v1/messages — send a JSON 2.0 interactive card. Returns message_id. */
  async sendCard(
    receiveId: string,
    card: object,
    receiveIdType: ReceiveIdType = 'user_id',
    uuid?: string,
  ) {
    const { data } = await this.http.request<{ message_id: string }>(
      'POST',
      '/open-apis/im/v1/messages',
      {
        query: { receive_id_type: receiveIdType },
        body: {
          receive_id: receiveId,
          msg_type: 'interactive',
          content: JSON.stringify(card),
          uuid,
        },
      },
    )
    return data.message_id
  }

  /** PATCH /im/v1/messages/:id — replace card content (e.g. after withdraw / expiry). */
  async updateCard(messageId: string, card: object) {
    await this.http.request('PATCH', `/open-apis/im/v1/messages/${messageId}`, {
      body: { content: JSON.stringify(card) },
    })
  }
}
