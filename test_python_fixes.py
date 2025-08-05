# Test file for Python fixes

# Dictionary with correct syntax
employees = {"pam": 30, "jim": 28}

for name, age in employees.items():
    print(f"{name.capitalize()} is {age} years old.")

# Correct indentation
if True:
    print("Correctly indented")

# Variable now accessible within its scope
# print(name)  # This would cause an error without the fix

# String conversion error (intentional, not fixed)
num = int("forty-two")

# Function with corrected logic
def display_name():
    name = "John"
    print(name)

display_name()