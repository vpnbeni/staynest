// nodemailer 10 ships no type definitions, and @types/nodemailer targets older versions.
// This declares only the part of the API that src/lib/mailer.ts uses.
declare module 'nodemailer' {
  export interface SmtpOptions {
    host: string
    port: number
    secure?: boolean
    auth?: { user: string; pass: string }
    connectionTimeout?: number
    greetingTimeout?: number
    socketTimeout?: number
  }
  export interface MailMessage {
    from: string
    to: string
    subject: string
    text: string
    html?: string
  }
  export interface Transporter {
    sendMail(message: MailMessage): Promise<{ messageId: string }>
    verify(): Promise<true>
    close(): void
  }
  export function createTransport(options: SmtpOptions): Transporter
  const nodemailer: { createTransport: typeof createTransport }
  export default nodemailer
}
