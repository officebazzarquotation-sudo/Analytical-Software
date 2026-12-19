import { calculateActivity } from "../../domain/customer-activity/activity"
import { addDays, DEMO_COVERAGE_START, DEMO_TODAY, financialYear } from "../../domain/dates"
import type { Customer, DemoState, FollowUpEvent, Invoice } from "../../domain/types"
import { demoProductData } from "./products"

const accounts: [string, string, number[], number][] = [
  ["Asterfen Trading", "Ahmedabad", [7], 1],
  ["Amberloom Industries", "Surat", [29, 31], 9],
  ["Brindleleaf Supply", "Vadodara", [58, 63], 43],
  ["Cedarvale Components", "Rajkot", [29, 32], 78],
  ["Copperfern Products", "Pune", [7, 8, 6], 8],
  ["Dovewick Packaging", "Mumbai", [88, 94], 105],
  ["Duneshore Enterprises", "Ahmedabad", [36, 22, 51, 28], 16],
  ["Eastwillow Materials", "Gandhinagar", [30], 25],
  ["Elmwave Industrial", "Surat", [7], 3],
  ["Fablegrove Distributors", "Pune", [59, 61], 82],
  ["Fernspire Supplies", "Rajkot", [91], 46],
  ["Goldmere Traders", "Mumbai", [14, 18], 51],
  ["Hallowreed Ventures", "Ahmedabad", [29, 33], 11],
  ["Ivorystep Products", "Vadodara", [0], 59],
  ["Juniperwick Manufacturing", "Surat", [61, 52], 21],
  ["Kitebrook Engineering", "Rajkot", [7], 10],
  ["Larkhaven Wholesale", "Pune", [29, 31], 45],
  ["Mapleridge Commodities", "Mumbai", [181], 0],
  ["Mistgrove Materials", "Ahmedabad", [31], 15],
  ["Northbriar Components", "Gandhinagar", [88, 92], 87],
  ["Oakmere Agencies", "Vadodara", [22, 37, 13, 44], 91],
  ["Pinecrest Supply Co.", "Surat", [30], 18],
  ["Quillstone Products", "Mumbai", [59, 61], 108],
  ["Redwillow Industrial", "Rajkot", [31], 34],
  ["Silverfen Solutions", "Ahmedabad", [30, 28], 5],
  ["Stonebloom Distributors", "Pune", [7, 8], 13],
  ["Thimblewood Enterprises", "Vadodara", [60], 60],
  ["Umberfield Trade Co.", "Mumbai", [0], 22],
  ["Violetbrook Materials", "Surat", [87, 93], 27],
  ["7 Lanterns Logistics", "Rajkot", [31, 29], 23],
]

export function makeInvoice(customer: Customer, billNo: string, date: string, amount: number, scenario: number): Invoice {
  const gst = scenario % 3 === 2 ? 0 : Math.round(amount * (scenario % 3 === 0 ? 0.18 : 0.12))
  return {
    customerId: customer.id,
    source: {
      poNo: "PO-" + billNo, billDate: date, poDate: addDays(date, -2), billNo, cd: "",
      partyName: customer.name, cityName: customer.city, partyGstinNo: "",
      gstAssessableAmount: gst === 0 ? 0 : amount,
      stateTaxAmount: scenario % 3 === 0 ? Math.floor(gst / 2) : null,
      centralTaxAmount: scenario % 3 === 0 ? Math.ceil(gst / 2) : null,
      integratedTaxAmount: scenario % 3 === 1 ? gst : null,
      cessAmount: 0, billAmount: amount + gst,
    },
  }
}

export function demoMobileNumbers(index: number): string[] {
  if (index % 5 === 4) return []
  const label = String(index + 1).padStart(2, "0")
  return index % 7 === 0 ? ["DEMO-" + label + "-A", "DEMO-" + label + "-B"] : ["DEMO-" + label + "-A"]
}

export function createDemoState(): DemoState {
  const customers = accounts.map(([name, city], index) => ({ id: "ob-" + (index + 1), name, city, mobileNumbers: demoMobileNumbers(index) }))
  const invoices: Invoice[] = []
  const monthWeights = [0.78, 0.82, 0.89, 0.72, 0.94, 0.85, 1.15, 1.05, 1.22, 1.07, 1.31, 1.2]

  for (const [index, [, , intervals, age]] of accounts.entries()) {
    const customer = customers[index]
    let date = addDays(DEMO_TODAY, -age)
    let purchase = 0
    while (date >= DEMO_COVERAGE_START) {
      const scale = monthWeights[Number(date.slice(5, 7)) - 1]
      const amount = Math.round((63_000 + ((index * 11_731 + purchase * 5_239) % 126_000)) * scale) * 10
      invoices.push(makeInvoice(customer, "DEMO-" + String(1001 + invoices.length), date, amount, index + purchase))
      const interval = intervals[purchase % intervals.length]
      if (!interval) break
      date = addDays(date, -interval)
      purchase += 1
    }
  }

  const overdue = customers.flatMap(customer => {
    const activity = calculateActivity(invoices.filter(invoice => invoice.customerId === customer.id), DEMO_TODAY)
    return activity.overdue ? [{ customer, activity }] : []
  })
  const followUps: FollowUpEvent[] = []
  for (const [index, { customer, activity }] of overdue.entries()) {
    if (index > 6) break
    followUps.push({
      id: "seed-" + index, customerId: customer.id, purchaseDate: activity.last, contactDate: addDays(DEMO_TODAY, -4),
      response: index === 4 ? "No requirement" : index === 0 ? "No response" : "Requirement expected",
      remarks: index === 4 ? "Customer will contact us when their stock is low." :
        index === 0 ? "Called the purchasing desk. Will try again." : "Purchasing team requested a callback.",
      nextDate: [2, 3, 5].includes(index) ? addDays(DEMO_TODAY, { 2: 5, 3: 0, 5: -1 }[index as 2 | 3 | 5]) : "",
      status: index === 4 ? "Completed" : [2, 3, 5].includes(index) ? "Scheduled" : index === 0 ? "Contacted" : "Pending",
    })
  }

  const previous = followUps[1]
  if (previous) followUps.unshift({
    ...previous, id: "seed-previous", contactDate: addDays(DEMO_TODAY, -9),
    response: "No response", remarks: "Left a message with the purchasing desk.", nextDate: "", status: "Contacted",
  })

  return {
    version: 2, customers, invoices, followUps, imports: [], readNotifications: [], ...demoProductData(invoices),
    settings: {
      financialYear: financialYear(DEMO_TODAY), amountType: "gross", dateFormat: "DD/MM/YYYY",
      theme: "light", companyName: "OB Analytical Software",
    },
  }
}

export function importFixture(today = DEMO_TODAY) {
  const { customers, invoices } = createDemoState()
  return [
    makeInvoice(customers[3], "DEMO-IMP-001", today, 2_942_500, 0),
    makeInvoice(customers[9], "DEMO-IMP-002", today, 2_386_000, 1),
    makeInvoice(customers[19], "DEMO-IMP-003", today, 3_160_000, 2),
    invoices[0],
    makeInvoice(customers[0], "", today, 1_100_000, 1),
  ]
}
