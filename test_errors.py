# 1 - Employee dictionary with corrected syntax
employees = {"pam": 30, "jim": 28}

for name, age in employees.items():
    print(f"{name.capitalize()} is {age} years old.")

# 2 - Correctly indented if statement
if True:
    print("This is a correctly indented if block")

# 3 - Using a variable defined in the current scope
name = "Alice"  # Define name before using it
print(name)

# 4 - Converting a valid integer string
num = int("123")
print(f"The number is: {num}")

# 5 - Function to display a name (with corrected scoping)
def display_name():
    global name  # Use the global variable if modifying it
    print(name)
    name = "John"
    print(f"Name after modification in function: {name}")

name = "Alice"  # Define name before calling the function
display_name()
print(f"Name after function call: {name}")

# 6 - Try-except block to catch potential errors
try:
    x = 10 / 0  # This will cause a ZeroDivisionError
except Exception as e:
    print(f"An exception occurred: {e}")

def convert_to_integer(user_input):
    try:
        number = int(user_input)
        print(f'Result of function: {number}')
    except ValueError:
        # Handle non-integer input
        print("Error: Invalid input! Please enter a valid integer.")

# Example usage
convert_to_integer("50.22")  # This will trigger the ValueError
convert_to_integer("abc")  # This will also trigger the ValueError