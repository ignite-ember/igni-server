/** What a section of the app page reports: a success becomes a toast, a refusal the page's one error banner. */
export type FeedbackVariant = 'success' | 'critical'

export interface Feedback {
  variant: FeedbackVariant
  message: string
}

export type OnFeedback = (variant: FeedbackVariant, message: string) => void
