async function fillRequiredInquiryContact(page) {
  const form = page.locator('.inquiry-dialog[open]');
  const country = form.locator('[name="phone_country"]');
  const name = form.locator('[name="display_name"]');
  const phone = form.locator('[name="phone"]');
  if (!(await country.inputValue())) await country.selectOption('CN');
  if (!(await name.inputValue()).trim()) await name.fill('Synthetic inquiry contact');
  if (!(await phone.inputValue()).trim()) await phone.fill('15900000000');
}

module.exports = { fillRequiredInquiryContact };
