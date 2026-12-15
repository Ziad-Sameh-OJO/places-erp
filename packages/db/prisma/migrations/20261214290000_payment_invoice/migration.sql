-- client 14/12 «الصفقة مقفولة بفاتورة؟»: none · places · other, per collection (null = recorded before the question)
ALTER TABLE "sales"."Payment" ADD COLUMN "invoice" TEXT;
