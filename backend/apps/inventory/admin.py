from django.contrib import admin

from .models import Product, PurchaseRecord, SalesRecord, StockRecord

admin.site.register(Product)
admin.site.register(SalesRecord)
admin.site.register(PurchaseRecord)
admin.site.register(StockRecord)
