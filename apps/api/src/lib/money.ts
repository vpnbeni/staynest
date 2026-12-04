/** The database stores integer paise; the API speaks rupees, the unit the UI shows. */
export const paiseToRupees = (paise: number): number => paise / 100
export const rupeesToPaise = (rupees: number): number => Math.round(rupees * 100)
