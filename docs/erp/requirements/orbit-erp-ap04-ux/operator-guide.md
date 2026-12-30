# Shipping settings and customer freight

GitBook draft for ERP settings operators, Sales, fulfilment and Finance.

## Configure a shipping service

Open **Shipping → Settings → Shipping methods** (**Versand → Einstellungen
→ Versandarten**). Choose manual, external, pickup or API fulfilment.
Set the sender and source warehouse where the service requires them.
An API method needs the applicable active account and product. For an
account with technical fulfilment, configure the connection under
**Carrier accounts** (**Versandkonten**). Tracking and operating
instructions belong to the carrier and method settings.

## Set and verify a customer price

In **Shipping costs** (**Versandkosten**), add a customer price profile,
choose a Finance currency, and attach it to the relevant shipping method.
Add the base and optional thresholds, surcharges or discounts, then
publish the revision with its validity. Model free freight with a zero
price or a free threshold on the selected shipping method. A new
revision changes new calculations from its effective date.

Use the simulator in **Shipping rules and zones** (**Versandregeln und
Zonen**). Enter the country, postal code, currency and valuation date.
Provide the required customer, channel, merchandise and confirmed or
estimated packaging data for the relevant rules. Read the matched rules,
base, threshold, adjustments and total. Resolve a reported conflict or
missing input before agreeing a price. The simulator preserves test order
and shipment state.

## Agree or amend freight in Sales

Select the shipping method in **Delivery details** (**Lieferdetails**) and
calculate the freight before saving the offer. An order draft also has a
**Shipping method** field for the selected service. Authorized operators can enter an agreed price, including
zero, with a reason. Check net, tax and gross. A tariff that uses
package count requires confirmation before a binding agreement.
Opening an accepted offer as an order preserves its freight.

For a released order, use **Amend order** (**Auftrag ändern**) and review the current and
proposed totals, tax groups and open positions. Enter a reason and
save the revision. Use the existing correction process when a freight
position is already bound to a delivery or invoice. An imported
Commerce agreement stays visible in order review. Use the normal
review and correction process for a discrepancy.

## Review shipping expenditure

With Logistics Settings permission, open the shipment cost view.
The view distinguishes customer freight, internal estimate, actual
transport fee and packaging. Review the currency, calculation date and
origin before comparing values. Enter the actual fee only once its
source is known. A value from Packtisch can support operational costing
after packing.

## Layout and accessibility

Use Orbit Studio to configure the approved tables, quick editing and
form layouts for the relevant role or personal profile. Restore the
standard layout from Studio if a customized view hides an optional
control. Use the application language and appearance settings for
German or English and light or dark mode.
