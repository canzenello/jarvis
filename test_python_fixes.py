# 1 - Employee Dictionary
employees = {"pam": 30, "jim": 28}  # Fixed syntax error, added quotes for keys

for name, age in employees.items():
    print(f"{name.capitalize()} is {age} years old.")

# 2 - Indentation Error
if True:
    print("This statement is now correctly indented")

# 3 - Variable Not Defined
# print(name)  # Removed because 'name' is not defined in this scope

# 4 - Invalid Integer Conversion
# num = int("forty-two")  # This would cause a ValueError
# Solution: Convert valid number strings or use eval (with caution)
# Example: num = int("123") or num = eval("[123]")

# 5 - Function Scope Issue
def display_name():
    global name  # Declare that we're using the global 'name' variable
    print(name.capitalize())
    name = "John"
    print(f"{name.capitalize()} has been updated")

display_name()

# 6 - Generic Exception Handling
try:
    # Example code that might raise an exception
    x = 10 / 0  # This will cause a ZeroDivisionError
except ZeroDivisionError as e:
    print(f"Caught a specific error: {e}")
except Exception as e:
    print(f"Caught a general error: {e}")

# 7 - Integer Conversion Function
def convert_to_integer(user_input):
    try:
        number = int(float(user_input))  # Convert to float first for more flexibility
        print(f'Result of function: {number}')
    except ValueError:
        print("Error: Invalid input! Please enter a valid number.")

convert_to_integer("50.22")
convert_to_integer("abc")